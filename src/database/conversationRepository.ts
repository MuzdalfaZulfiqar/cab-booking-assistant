
import db from "./database.js";
import type { ChatMessage } from "../services/gemini.js";


// Create a new conversation and return its ID.
export function createConversation(
  title: string = "New Conversation"
): number {
  const result = db
    .prepare(
      `INSERT INTO conversations (title)
       VALUES (?)`
    )
    .run(title);

  return Number(result.lastInsertRowid);
}

// Save one message belonging to a conversation.
export function saveMessage(
  conversationId: number,
  message: ChatMessage
): number {
  const result = db
    .prepare(
      `INSERT INTO messages (
        conversation_id,
        role,
        content,
        tool_calls,
        tool_call_id,
        name
      )
      VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      conversationId,
      message.role,
      message.content,
      message.tool_calls ? JSON.stringify(message.tool_calls) : null,
      message.tool_call_id ?? null,
      message.name ?? null
    );

  db.prepare(
    `UPDATE conversations
     SET updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(conversationId);

  return Number(result.lastInsertRowid);
}

// Retrieve all messages for a conversation in their original order.
type MessageRow = {
  role: string;
  content: string | null;
  tool_calls: string | null;
  tool_call_id: string | null;
  name: string | null;
};

// Retrieve a conversation in the exact order its messages were saved.
export function getConversationMessages(
  conversationId: number
): ChatMessage[] {
  const rows = db
    .prepare(
      `SELECT role, content, tool_calls, tool_call_id, name
       FROM messages
       WHERE conversation_id = ?
       ORDER BY id ASC`
    )
    .all(conversationId) as MessageRow[];

  return rows.map((row) => {
    if (!["user", "assistant", "tool"].includes(row.role)) {
      throw new Error(`Invalid message role in database: ${row.role}`);
    }

    return {
      role: row.role as ChatMessage["role"],
      content: row.content,
      ...(row.tool_calls
        ? { tool_calls: JSON.parse(row.tool_calls) }
        : {}),
      ...(row.tool_call_id
        ? { tool_call_id: row.tool_call_id }
        : {}),
      ...(row.name ? { name: row.name } : {}),
    };
  });
}


export function saveMessages(
  conversationId: number,
  messages: ChatMessage[]
): void {
  const saveAll = db.transaction(() => {
    for (const message of messages) {
      saveMessage(conversationId, message);
    }
  });

  saveAll();
}

export type ConversationSummary = {
  summary: string;
  lastSummarizedMessageId: number;
};

export function getConversationSummary(
  conversationId: number
): ConversationSummary {
  const row = db


    .prepare(
      `SELECT summary, last_summarized_message_id
       FROM conversation_summaries
       WHERE conversation_id = ?`
    )
    .get(conversationId) as
    | {
        summary: string;
        last_summarized_message_id: number;
      }
    | undefined;

  // A new conversation won't have a summary yet.
  if (!row) {
    return {
      summary: "",
      lastSummarizedMessageId: 0,
    };
  }

  return {
    summary: row.summary,
    lastSummarizedMessageId: row.last_summarized_message_id,
  };
}


// selects older messages that have not yet been summarized,
export function getMessagesToSummarize(
  conversationId: number,
  recentTurnsToKeep: number
): {
  messages: ChatMessage[];
  lastMessageId: number;
} {

    // get the summary for that conversation
  const summary = getConversationSummary(conversationId);


//   get all the messages for that conversation from db
  const rows = db
    .prepare(
      `SELECT id, role, content, tool_calls, tool_call_id, name
       FROM messages
       WHERE conversation_id = ?
       ORDER BY id ASC`
    )
    .all(conversationId) as (MessageRow & { id: number })[];

  // Find the array indexes of all user messages.
  const userMessageIndexes = rows
    .map((message, index) =>
      message.role === "user" ? index : -1
    )
    .filter((index) => index !== -1);

  // We must leave the most recent turns out of the summary.
  if (userMessageIndexes.length <= recentTurnsToKeep) {
    return {

        // means no msgs to summarize
      messages: [],
      lastMessageId: summary.lastSummarizedMessageId,
    };
  }

  // Find where the recent turns begin.
  const cutoffIndex =
    userMessageIndexes[
      userMessageIndexes.length - recentTurnsToKeep
    ];
    // here it will return the index of the rows array where the actual recent turn starts that we dont need to use for summarization

  // Only select older messages that haven't been summarized.
  const eligibleRows = rows
    .slice(0, cutoffIndex)  // keep only the part from zero to cutoffindex since these are ones needs to be summarized
    .filter(
      (row) => row.id > summary.lastSummarizedMessageId
  );  // filter only the rows whose id is greater than the last summarized msg id 

    // so we took all msgs from db for that conversation, we find the indexes of the msgs with role user , cut the array to the point before the turns to keep(means the actual recent msgs context that we want to send as it is) and now from remaining array only take the msgs from starting from last msg id to that index before turntokeep

  if (eligibleRows.length === 0) {
    return {
      messages: [],
      lastMessageId: summary.lastSummarizedMessageId,
    };
  }

//   convert db rows into our chat msg format
  const messages: ChatMessage[] = eligibleRows.map((row) => {
    if (!["user", "assistant", "tool"].includes(row.role)) {
      throw new Error(`Invalid message role: ${row.role}`);
    }

    return {
      role: row.role as ChatMessage["role"],
      content: row.content,
      ...(row.tool_calls
        ? { tool_calls: JSON.parse(row.tool_calls) }
        : {}),
      ...(row.tool_call_id
        ? { tool_call_id: row.tool_call_id }
        : {}),
      ...(row.name ? { name: row.name } : {}),
    };
  });

  return {
    messages,
    // return the id of the resent msg used for summarization
    lastMessageId: eligibleRows[eligibleRows.length - 1].id,
  };
}


export function saveConversationSummary(
  conversationId: number,
  summary: string,
  lastMessageId: number
): void {
  db.prepare(
    `INSERT INTO conversation_summaries (
      conversation_id,
      summary,
      last_summarized_message_id
    )
    VALUES (?, ?, ?)
    ON CONFLICT(conversation_id)
    DO UPDATE SET
      summary = excluded.summary,
      last_summarized_message_id =
        excluded.last_summarized_message_id,
      updated_at = CURRENT_TIMESTAMP`
  ).run(conversationId, summary, lastMessageId);
}