
import {
  createConversation,
  saveMessage,
  getConversationMessages,
} from "./conversationRepository.js";

const conversationId = createConversation("My first conversation");

console.log("Created conversation:", conversationId);

// Save a user message.
saveMessage(conversationId, {
  role: "user",
  content: "What are the Sedan rates?",
});

// Save an assistant response.
saveMessage(conversationId, {
  role: "assistant",
  content: "The Sedan rate is 30 per kilometer.",
});

// Retrieve the conversation.
const messages = getConversationMessages(conversationId);

console.log("Retrieved messages:");
console.log(messages);
