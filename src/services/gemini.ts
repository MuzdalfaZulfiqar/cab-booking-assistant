// Handles API communication
import { preprocessMessagesForSummary } from "./contextManager.js";
const apiKey = process.env.CHATBOT_GEMINI_API_KEY;
const GEMINI_API_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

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

if (!apiKey) {
  throw new Error("GEMINI_API_KEY is missing");
}

const tools = [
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
                  description: "The answer value sent back to Gemini if selected.",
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
): Promise<string> {
  // Convert the older conversation messages into readable text.
  // Convert older conversation messages into readable text.
  const conversationText = preprocessMessagesForSummary(newMessages);

  const response = await fetch(GEMINI_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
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
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Gemini summary API error: ${error}`);
  }

  const data = await response.json();
  const summary = data.choices?.[0]?.message?.content;

  if (typeof summary !== "string" || !summary.trim()) {
    throw new Error("Gemini returned an empty conversation summary");
  }

  return summary.trim();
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


export async function askGemini(messages: ChatMessage[]): Promise<ChatMessage> {
  const response = await fetch(GEMINI_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: GEMINI_MODEL,
         messages: [
        {
          role: "system",
          content: SYSTEM_INSTRUCTIONS,
        },
        ...messages,
      ],
      tools, // the request to gemini includes this to guide it about our available tools
      tool_choice: "auto", // means Gemini decides whether to call the function or respond normally.

      // "none" - Prevents the model from calling tools. It must respond without using them.
      // "required" - Requires the model to make at least one tool call, if supported by the model and endpoint.
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Gemini API error: ${error}`);
  }

  const data = await response.json();

  return data.choices[0].message;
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
