// the main control of the application
import {
  createConversation,
  saveMessages,
  getConversationSummary,
  getMessagesToSummarize,
  saveConversationSummary,
} from "./database/conversationRepository.js";

import "dotenv/config";
import readline from "node:readline";
import {
  askGemini,
  generateConversationSummary,
  type ChatMessage,
  type ToolCall,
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
): Promise<void> {
  // first get the new messages that havent been summarized yet
  const { messages, lastMessageId } = getMessagesToSummarize(
    conversationId,
    recentTurnsToKeep,
  );

  // Nothing new is old enough to summarize.
  if (messages.length === 0) {
    return;
  }

  // get the exisitng summary for the previous msgs if it exists if it doesnt it is handled in the method it returns
  const existingSummary = getConversationSummary(conversationId);

  console.log("\nUpdating conversation summary...");

  console.log("\nExisting summary:");
  console.log(existingSummary.summary || "No previous summary.");

  console.log("\nMessages being summarized:");
  console.log(messages);

  const updatedSummary = await generateConversationSummary(
    existingSummary.summary,
    messages,
  );

  console.log("\nGenerated Summary:");
  console.log(updatedSummary);

  saveConversationSummary(conversationId, updatedSummary, lastMessageId);

  console.log("Conversation summary updated successfully.");
}

async function main() {
  const messages: ChatMessage[] = [];
  console.log("\nWelcome to Cab Booking Assistant!");
  console.log("Type 'exit' to quit.\n");

  const conversationId = createConversation();

  console.log("Conversation ID:", conversationId);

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

    const turnStart = messages.length;

    // push the question user asked to the messages array
    messages.push({
      role: "user",
      content: prompt,
    });

    try {
      // pass the user imput to gemini and wait for its response

      // Update the summary before sending the new message to Gemini.
      try {
        await updateConversationSummary(conversationId, MAX_RECENT_TURNS - 1);
      } catch (error) {
        console.error("Failed to update conversation summary:", error);
      }

      // Pass the updated summary and recent messages to Gemini.
      let response = await askGemini(
        buildContext(messages, getConversationSummary(conversationId).summary),
      );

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
          console.log(`\nExecuting tool: ${toolCall.function.name}`);

          let result: unknown;

          if (toolCall.function.name === "ask_clarification") {
            result = await askForClarification(toolCall);
          } else {
            result = executeTool(toolCall);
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
        response = await askGemini(
          buildContext(
            messages,
            getConversationSummary(conversationId).summary,
          ),
        );
      }

      // Save and display Gemini's final response.
      messages.push(response);

      // Save the complete user turn, including any tool calls and results.
      const completedTurn = messages.slice(turnStart);

      // First, save the complete conversation turn.
      saveMessages(conversationId, completedTurn);

      console.log("\nGemini:", response.content, "\n");
    } catch (error) {
      // Roll back this turn if something fails.
      messages.splice(turnStart);
      console.error("Error:", error);
    }
  }

  //   It stops the app from listening for more keyboard input so it can shut down cleanly
  rl.close();
}

main().catch(console.error);
