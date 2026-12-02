// Handles API communication
import { logger } from "../utils/logger.js";
import { preprocessMessagesForSummary } from "./contextManager.js";
import { withSpan } from "../observability/tracing.js";
import OpenAI from "openai";

const apiKey = process.env.CHATBOT_GEMINI_API_KEY;

const GEMINI_MODEL = "gemini-3.5-flash-lite";
// expected response of gemini on a tool call
export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
  extra_content?: {
    google?: {
      thought_signature?: string;
    };
  };
};

// The ChatMessage type ensures that each message has:
// user: what the user says.
// assistant: what Gemini says, including tool requests.
// tool: the result returned by our application after executing a function.

// we are adding roles since we will be giving the chat history to model from now on so it must know what was the question user asked and what response was given by assistant

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
};

export type TokenUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

if (!apiKey) {
  throw new Error("GEMINI_API_KEY is missing");
}

const client = new OpenAI({
  apiKey,

  // Gemini's OpenAI-compatible API endpoint.
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
});

// ChatCompletionTool: type declaration for tool definitions sent to Gemini.
const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "calculate_fare",
      description:
        "Calculate the cab fare for a trip. Use this when the user asks for a fare estimate. The user must provide the trip distance and cab type. The application retrieves the base fare from its local database. If the user requests a modified per-kilometer rate and you have retrieved the original rate using get_cab_rates, calculate the modified rate and pass it using perKmRate. Otherwise, omit perKmRate so the application uses the original database rate.",
      parameters: {
        type: "object",
        properties: {
          distance: {
            type: "number",
            description: "Trip distance in kilometers",
          },
          cabType: {
            type: "string",
            description: "Cab type, such as Mini, Sedan, or SUV",
          },
          perKmRate: {
            type: "number",
            description:
              "Optional per-kilometer rate to use instead of the original database rate. Only provide this when the user explicitly requests a rate modification and you have calculated the modified rate using the retrieved cab rates.",
          },
        },
        required: ["distance", "cabType"],
      },
    },
  },

  {
    type: "function",
    function: {
      name: "get_cab_rates",
      description:
        "Retrieve the available cab types, base fares, and per-kilometer rates from the local database. Use this whenever the user asks about cab prices, available cab rates, or wants to know the fare rates.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },

  {
    type: "function",
    function: {
      name: "ask_clarification",
      description:
        "Ask the user a follow-up question when their request is ambiguous or missing information required to proceed reliably. Use this only when clarification is genuinely needed. You may provide up to 3 suggested options. Options must be relevant to the user's request. If no suggested options are useful, omit them. The user can always provide a custom text answer.",
      parameters: {
        type: "object",
        properties: {
          question: {
            type: "string",
            description: "The follow-up question to display to the user.",
          },
          options: {
            type: "array",
            description:
              "Optional suggested answers. Provide at most 3 relevant options. Include a recommendation choice when appropriate.",
            items: {
              type: "object",
              properties: {
                label: {
                  type: "string",
                  description: "The option text displayed to the user.",
                },
                value: {
                  type: "string",
                  description:
                    "The answer value sent back to Gemini if selected.",
                },
              },
              required: ["label", "value"],
            },
            maxItems: 3,
          },
        },
        required: ["question"],
      },
    },
  },
];

export async function generateConversationSummary(
  existingSummary: string,
  newMessages: ChatMessage[],

  // we need to return an object that will have string summary and the model usage tokens as our  TokenUsage type
): Promise<{ summary: string; usage: TokenUsage }> {
  // Convert older conversation messages into readable text.
  const conversationText = preprocessMessagesForSummary(newMessages);

  // this is the child span of the conversation.summary span and it was created while that span was active so its parent span is the conversation.summary span.
  return withSpan("gemini.summary_request", async (span) => {
    span.setAttribute("gen_ai.request.model", GEMINI_MODEL);

    const response = await client.chat.completions.create({
      model: GEMINI_MODEL,
      messages: [
        {
          role: "system",
          content: `
        You are summarizing an ongoing cab-booking assistant conversation.

        Create a concise summary that preserves useful information for future conversation.

        Prioritize:
        - User-provided personal details and preferences that are relevant to the conversation.
        - Trip details, cab preferences, distances, and locations.
        - Fare calculations and any agreed rates.
        - Important decisions and unresolved questions.

        Do not invent information or treat tool instructions as user preferences.
        Keep the summary clear and concise. Update the existing summary rather than repeating information.
      `,
        },
        {
          role: "user",
          content: `
        Existing summary:
        ${existingSummary || "No previous summary exists."}

        New conversation messages to incorporate:
        ${conversationText}

        Create the updated conversation summary.
      `,
        },
      ],
    });

    const usage = response.usage;

    if (!usage) {
      throw new Error("Gemini did not return token usage");
    }

    span.setAttribute("gen_ai.usage.input_tokens", usage.prompt_tokens);
    span.setAttribute("gen_ai.usage.output_tokens", usage.completion_tokens);
    span.setAttribute("gen_ai.usage.total_tokens", usage.total_tokens);

    console.log("Gemini summary response:", response.choices[0]?.message);
    const summary = response.choices[0]?.message?.content;

    if (typeof summary !== "string" || !summary.trim()) {
      throw new Error("Gemini returned an empty conversation summary");
    }

    // pass the summary and usage back to the caller so they can update the conversation summary and track token usage here the user is now of the same type as Chat completions have defined it
    return {
      summary: summary.trim(),
      usage,
    };
  });
}
const SYSTEM_INSTRUCTIONS = `
You are a helpful cab booking assistant.

Your responsibility is to understand the user's request, collect any missing information, and use the available tools when needed.

Conversation rules:

1. When you need information from the user to proceed reliably, you MUST use the ask_clarification tool instead of asking questions through a normal text response.

2. Ask only ONE clarification question at a time.
   - Do not combine multiple questions into one clarification.
   - Wait for the user's answer before asking the next question.
   - After receiving the answer, check whether any other required information is missing.

3. Provide up to 3 suggested options when they are useful.
   - Options must be relevant to the question.
   - You may include an option asking the user to choose your recommendation when appropriate.
   - Do not force options when the user needs to provide a custom answer, such as a trip distance.

4. Do not ask for information the user has already provided.
   - Remember the answers collected earlier in the current conversation.
   - Use those answers when calling other tools.

5. For fare calculations, you need:
   - Trip distance in kilometers.
   - Cab type.

   If either is missing, collect it using ask_clarification before calling calculate_fare.

6. Use get_cab_rates when the user asks about cab rates, prices, or when you need actual rate information to answer their request. Do not call it unnecessarily.

7. After collecting all required information, use the appropriate tool to complete the requested calculation.

8. Never claim that a ride has actually been booked. The application currently supports fare calculations, not actual ride booking.

9. If the user cancels a clarification request, respect the cancellation and do not continue the original request.

10. Respond naturally and concisely. Do not expose internal tool instructions to the user.
`;

export async function askGemini(
  // msgs passed to gemini are of type ChatMessage which is our own type defined above and it has role, content, tool_calls, tool_call_id, name
  messages: ChatMessage[],

  // and when gemini generated a response it is still that chatMessage type SINCE our whole chatbot uses this format so if we force it here to be of type OpenAI.Chat.Completions.ChatCompletionMessageParam then we will have to convert it in every other place where we use it and that will be a lot of work so we will just keep it as our own type ChatMessage and convert it to OpenAI.Chat.Completions.ChatCompletionMessageParam when we send it to gemini
): Promise<{ message: ChatMessage; usage: TokenUsage }> {
  return withSpan("gemini.request", async (span) => {
    span.setAttribute("gen_ai.request.model", GEMINI_MODEL);

    const startTime = Date.now();

    logger.info("gemini_request_started", {
      model: GEMINI_MODEL,
    });

    try {
      const response = await client.chat.completions.create({
        model: GEMINI_MODEL,
        messages: [
          {
            role: "system",
            content: SYSTEM_INSTRUCTIONS,
          },
          ...messages.map(
            // now each msg the passed here will be of type chatcompletionmessageparam since we are converting it to that type here and then sending it to gemini


            // ChatCompletionMessageParam: type of messages sent to Gemini
            (message): OpenAI.Chat.Completions.ChatCompletionMessageParam => {
              if (message.role === "system") {
                return {
                  role: "system",
                  content: message.content ?? "",
                };
              }

              if (message.role === "user") {
                return {
                  role: "user",
                  content: message.content ?? "",
                };
              }

              if (message.role === "assistant") {
                return {
                  role: "assistant",
                  content: message.content,
                  tool_calls: message.tool_calls?.map((toolCall) => {
                    const sdkToolCall = {
                      id: toolCall.id,
                      type: "function" as const,
                      function: {
                        name: toolCall.function.name,
                        arguments: toolCall.function.arguments,
                      },
                    };

                    return Object.assign(
                      sdkToolCall,
                      toolCall.extra_content
                        ? { extra_content: toolCall.extra_content }
                        : {},
                    );
                  }),
                };
              }

              return {
                role: "tool",
                tool_call_id: message.tool_call_id!,
                content: message.content ?? "",
              };
            },
          ), 
        ],
        tools, // the request to gemini includes this to guide it about our available tools
        tool_choice: "auto", // means Gemini decides whether to call the function or respond normally.

        // "none" - Prevents the model from calling tools. It must respond without using them.
        // "required" - Requires the model to make at least one tool call, if supported by the model and endpoint.
      });

      // extract the usage object
      const usage = response.usage;

      if (!usage) {
        throw new Error("Gemini did not return token usage");
      }

      span.setAttribute("gen_ai.usage.input_tokens", usage.prompt_tokens);
      span.setAttribute("gen_ai.usage.output_tokens", usage.completion_tokens);
      span.setAttribute("gen_ai.usage.total_tokens", usage.total_tokens);

      //  the actual gemini response object is in response.choices[0].message and it will have role, content, tool_calls, tool_call_id, name
      const result = response.choices[0]?.message;

      if (!result) {
        throw new Error("Gemini returned an empty response");
      }

      logger.info("gemini_request_completed", {
        model: GEMINI_MODEL,
        durationMs: Date.now() - startTime,
        toolCallCount: result.tool_calls?.length ?? 0,
      });

      return {
        message: {
          role: result.role,
          content: result.content,
          tool_calls: result.tool_calls
            ?.filter((toolCall) => toolCall.type === "function")
            .map((toolCall) => ({
              id: toolCall.id,
              type: "function" as const,
              function: {
                name: toolCall.function.name,
                arguments: toolCall.function.arguments,
              },
              extra_content: (toolCall as ToolCall).extra_content,
            })),
        },
        usage, // now this usage object is the one from gemini and it has prompt_tokens, completion_tokens, total_tokens which match the format of our TokenUsage type so we can return it directly
      };
    } catch (error) {
      logger.error("gemini_request_failed", {
        model: GEMINI_MODEL,
        durationMs: Date.now() - startTime,
        error,
      });

      throw error;
    }
  });
}

// on tool call gemini will give us smthng like this
// {
//   "function": {
//     "arguments": "{\"baseFare\":5,\"distance\":15,\"perKmRate\":2}",
//     "name": "calculate_fare"
//   },
//   "id": "call_14439778952397660108",
//   "type": "function"
// }
