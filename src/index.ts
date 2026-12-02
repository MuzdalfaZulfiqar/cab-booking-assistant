// the main control of the application
import {
  createConversation,
  saveMessages,
  getConversationSummary,
  getMessagesToSummarize,
  saveConversationSummary,
} from "./database/conversationRepository.js";

import { logger } from "./utils/logger.js";

import { SpanStatusCode } from "@opentelemetry/api";
import { tracer, withSpan } from "./observability/tracing.js";
import { shutdownTelemetry } from "./instrumentation.js";

import "dotenv/config";
import readline from "node:readline";
import {
  askGemini,
  generateConversationSummary,
  type ChatMessage,
  type ToolCall,
  type TokenUsage,
} from "./services/gemini.js";
import { calculateFare } from "./tools/fareCalculator.js";
import { getCabRates } from "./tools/cabRates.js";
import { buildContext, MAX_RECENT_TURNS } from "./services/contextManager.js";

// Creating a readline interface readline allows us to
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function executeTool(toolCall: ToolCall): unknown {
  switch (toolCall.function.name) {
    case "get_cab_rates":
      return getCabRates();

    case "calculate_fare": {
      console.log("Tool call's arguments are : ", toolCall.function.arguments);
      const args = JSON.parse(toolCall.function.arguments) as {
        distance: number;
        cabType: string;
        perKmRate?: number;
      };

      if (typeof args.cabType !== "string" || !args.cabType.trim()) {
        throw new Error("Invalid cab type");
      }

      return calculateFare(args.distance, args.cabType, args.perKmRate);
    }

    default:
      throw new Error(`Unknown tool: ${toolCall.function.name}`);
  }
}

async function askForClarification(toolCall: ToolCall): Promise<unknown> {
  // convert string into a JavaScript object
  const args = JSON.parse(toolCall.function.arguments) as {
    question: string;
    options?: (
      | string
      | {
          label: string;
          value: string;
        }
    )[];
  };

  if (typeof args.question !== "string" || !args.question.trim()) {
    throw new Error("Invalid clarification question");
  }

  console.log("tool call  question: ", args.question);
  console.log("tool call options : ", args.options);
  const rawOptions = args.options ?? [];

  if (!Array.isArray(rawOptions) || rawOptions.length > 3) {
    throw new Error("Invalid clarification options");
  }

  const options = rawOptions.map((option) => {
    // Handle options returned as simple strings.
    if (typeof option === "string" && option.trim()) {
      return {
        label: option.trim(),
        value: option.trim(),
      };
    }

    // Handle options returned as objects.
    if (
      typeof option === "object" &&
      option !== null &&
      typeof option.label === "string" &&
      option.label.trim() &&
      typeof option.value === "string" &&
      option.value.trim()
    ) {
      return {
        label: option.label.trim(),
        value: option.value.trim(),
      };
    }

    throw new Error("Invalid clarification option");
  });

  console.log(`\nGemini: ${args.question}\n`);

  if (options.length > 0) {
    options.forEach((option, index) => {
      console.log(`${index + 1}. ${option.label}`);
    });

    console.log("\nYou can also type your own answer.");
  }

  console.log("Type 'cancel' to cancel this request.");

  while (true) {
    const answer: string = await new Promise((resolve) => {
      rl.question("\nYou: ", resolve);
    });

    // removes extra spaces from answer
    const trimmedAnswer = answer.trim();

    // if nothing entered yet ask the user to answer
    if (!trimmedAnswer) {
      console.log("Please enter an answer.");
      continue;
    }

    // Case 1 User enters cancel
    if (trimmedAnswer.toLowerCase() === "cancel") {
      console.log("\nCancelling your current request...");

      return {
        cancelled: true,
        message:
          "The user cancelled the current request. Do not continue processing it or ask further clarification questions. Acknowledge the cancellation.",
      };
    }

    // case 2 user selects one of the options
    // Check whether the user selected one of the displayed options.
    const selectedIndex = Number(trimmedAnswer) - 1;

    if (
      options.length > 0 &&
      Number.isInteger(selectedIndex) &&
      selectedIndex >= 0 &&
      selectedIndex < options.length
    ) {
      const selectedOption = options[selectedIndex];

      return {
        answer: selectedOption.value,
        selectedOption: selectedOption.label,
      };
    }

    // case 3 user entered a custom input
    // If the user did not select a number, treat the input as a custom answer.
    return {
      answer: trimmedAnswer,
      selectedOption: null,
    };
  }
}

async function updateConversationSummary(
  conversationId: number,
  recentTurnsToKeep: number = MAX_RECENT_TURNS,
): Promise<TokenUsage | null> {
  // first get the new messages that havent been summarized yet
  const { messages, lastMessageId } = getMessagesToSummarize(
    conversationId,
    recentTurnsToKeep,
  );

  // Nothing new is old enough to summarize.
  if (messages.length === 0) {
    return null;
  }

  // get the exisitng summary for the previous msgs if it exists if it doesnt it is handled in the method it returns
  const existingSummary = getConversationSummary(conversationId);

  console.log("\nUpdating conversation summary...");

  // console.log("\nExisting summary:");
  // console.log(existingSummary.summary || "No previous summary.");

  // console.log("\nMessages being summarized:");
  // console.log(messages);

  // the span is created within this function and it is a child span of the conversation.summary span because it was created.
  const summaryResult = await generateConversationSummary(
    existingSummary.summary,
    messages,
  );

  const updatedSummary = summaryResult.summary;

  console.log("\nGenerated Summary:");
  // console.log(updatedSummary);

  saveConversationSummary(conversationId, updatedSummary, lastMessageId);

  console.log("Conversation summary updated successfully.");
  return summaryResult.usage;
}

async function main() {
  const messages: ChatMessage[] = [];
  console.log("\nWelcome to Cab Booking Assistant!");
  console.log("Type 'exit' to quit.\n");

  const conversationId = createConversation();

  logger.info("conversation_created", {
    conversationId,
  });

  //   we want the chatbot to continue running until the user explicitly exits.
  while (true) {
    // take the user input
    const prompt: string = await new Promise((resolve) => {
      rl.question("You: ", resolve);
    });

    // break out of loop if user enters exit
    if (prompt.toLowerCase() === "exit") {
      console.log("Goodbye!");
      break;
    }

    if (!prompt.trim()) {
      continue;
    }

    logger.info("user_message_received", {
      conversationId,
      messageLength: prompt.length,
    });

    const turnStart = messages.length;

    // push the question user asked to the messages array
    messages.push({
      role: "user",
      content: prompt,
    });

    //  created a new span with name user_turn once created we have its access through span
    // it will generate span id, trace id, record the start time and other metadata for this span
    await tracer.startActiveSpan("user_turn", async (span) => {
      span.setAttribute("conversation.id", String(conversationId));
      span.setAttribute("user.message.length", prompt.length);

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let totalTokens = 0;
      try {
        // pass the user imput to gemini and wait for its response

        // Update the summary before sending the new message to Gemini.
        try {
          // creating the conversation.summary span and it will be a child span of the user_turn span because it was created while the user_turn span was active
          const summaryUsage = await withSpan(
            "conversation.summary",
            () =>
              // this operation now updates the summary in db as well as return any usage tokens so we store them in summaryUsage
              updateConversationSummary(conversationId, MAX_RECENT_TURNS - 1),
            {
              "conversation.id": String(conversationId),
            },
          );

          // within the same user turn we want to also store the usage tokens for the summary update so we add them to the total tokens for this user turn
          if (summaryUsage) {
            totalInputTokens += summaryUsage.prompt_tokens;
            totalOutputTokens += summaryUsage.completion_tokens;
            totalTokens += summaryUsage.total_tokens;
          }
        } catch (error) {
          logger.error("conversation_summary_update_failed", {
            conversationId,
            error,
          });
        }

        // Pass the updated summary and recent messages to Gemini.
        const context = await withSpan(
          "context.build",
          () =>
            buildContext(
              messages,
              getConversationSummary(conversationId).summary,
            ),
          {
            "conversation.id": String(conversationId),
          },
        );

        const geminiResult = await askGemini(context);
        let response = geminiResult.message;

        totalInputTokens += geminiResult.usage.prompt_tokens;
        totalOutputTokens += geminiResult.usage.completion_tokens;
        totalTokens += geminiResult.usage.total_tokens;

        console.log("Gemini response:", JSON.stringify(response, null, 2));

        //   tool_calls is an array of object where each object represents one tool to be called
        // Keep executing tools until Gemini returns a normal response.
        while (response.tool_calls?.length) {
          // Save Gemini's complete tool-call message in history.
          messages.push(response);
          let requestCancelled = false;
          // console.log(
          //   "Message saved before making call to gemini : ",
          //   messages,
          //   " and tool call length is : ",
          //   response.tool_calls.length,
          // );

          // Execute every tool requested in the current Gemini response

          for (const toolCall of response.tool_calls) {
            const toolName = toolCall.function.name;
            const startTime = Date.now();

            logger.info("tool_execution_started", {
              conversationId,
              toolName,
            });

            let result: unknown;

            try {
              result = await withSpan(
                "tool.execute",
                async (span) => {
                  span.setAttribute("tool.name", toolName);

                  if (toolName === "ask_clarification") {
                    return await askForClarification(toolCall);
                  }

                  return executeTool(toolCall);
                },
                {
                  "conversation.id": String(conversationId),
                },
              );

              logger.info("tool_execution_completed", {
                conversationId,
                toolName,
                durationMs: Date.now() - startTime,
              });
            } catch (error) {
              logger.error("tool_execution_failed", {
                conversationId,
                toolName,
                durationMs: Date.now() - startTime,
                error,
              });

              throw error;
            }

            //   console.log("Tool result:", result);

            // Send the function result back to Gemini.
            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              name: toolCall.function.name,
              content: JSON.stringify(result),
            });

            // Check whether the user cancelled the current request.
            if (
              typeof result === "object" &&
              result !== null &&
              "cancelled" in result &&
              result.cancelled === true
            ) {
              requestCancelled = true;
              break;
            }
          }

          if (requestCancelled) {
            response = {
              role: "assistant",
              content:
                "Your request has been cancelled. Let me know whenever you're ready to continue.",
            };

            break;
          }

          // console.log(
          //   "message passed to gemini after the function execution : ",
          //   messages,
          // );
          // Ask Gemini to continue using the tool result.
          const context = await withSpan(
            "context.build",
            () =>
              buildContext(
                messages,
                getConversationSummary(conversationId).summary,
              ),
            {
              "conversation.id": String(conversationId),
            },
          );

          const geminiResult = await askGemini(context);
          response = geminiResult.message;

          totalInputTokens += geminiResult.usage.prompt_tokens;
          totalOutputTokens += geminiResult.usage.completion_tokens;
          totalTokens += geminiResult.usage.total_tokens;
        }

        // Save and display Gemini's final response.
        messages.push(response);

        // Save the complete user turn, including any tool calls and results.
        const completedTurn = messages.slice(turnStart);

        // First, save the complete conversation turn.
        await withSpan(
          "database.save",
          () => saveMessages(conversationId, completedTurn),
          {
            "conversation.id": String(conversationId),
            "message.count": completedTurn.length,
          },
        );

        console.log("\nGemini:", response.content, "\n");
      } catch (error) {
        // Record failure regarding the span
        span.recordException(
          error instanceof Error ? error : new Error(String(error)),
        );

        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : String(error),
        });

        messages.splice(turnStart);
        console.error("Error:", error);
      } finally {
        // End the span for this user turn

        // Whether the operation succeeds or fails, we want to end the span. Because OpenTelemetry needs the span's end time to calculate its duration
        // the sdk will pass to processor and it will finally be passed to the exporter.
        span.setAttribute("gen_ai.usage.input_tokens", totalInputTokens);
        span.setAttribute("gen_ai.usage.output_tokens", totalOutputTokens);
        span.setAttribute("gen_ai.usage.total_tokens", totalTokens);

        span.end();
      }
    });

    //   It stops the app from listening for more keyboard input so it can shut down cleanly
  }
  rl.close();
}

main()
  .catch((error) => {
    logger.error("application_failed", { error });
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await shutdownTelemetry();
      logger.info("telemetry_shutdown_completed");
    } catch (error) {
      logger.error("telemetry_shutdown_failed", { error });
      process.exitCode = 1;
    }
  });

// shutdownTelemetry() will call sdk.shutdown() which will shutdown the span processor and the exporter. The span processor will call FileSpanExporter.shutdown() which will call FileSpanExporter.forceFlush() to ensure that all spans are written to the file before the application exits.
// → sdk.shutdown()
// → span processor shutdown
// → FileSpanExporter.shutdown()
// → FileSpanExporter.forceFlush()
