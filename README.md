# Cab Booking Assistant

A conversational cab fare assistant built with TypeScript and Google's Gemini API. It uses function calling to collect trip details, retrieve cab rates, and calculate estimated fares. SQLite is used to persist conversations, while AI-generated summaries help maintain context across longer conversations.

## Features

- Natural-language conversations powered by Gemini.
- Function calling for cab rate retrieval and fare calculation.
- Dynamic clarification when trip details are missing.
- SQLite-based conversation persistence.
- AI-powered conversation summarization.
- Recent conversation context management.

## Tech Stack

- TypeScript
- Node.js
- Google Gemini API
- SQLite (better-sqlite3)
- tsx

## Getting Started

**1. Clone the repository**

```bash
git clone <your-repository-url>
cd cab-booking-assistant
```

**2. Install dependencies**

```bash
npm install
```

**3. Configure environment variables**

Create a `.env` file in the project root:

```env
CHATBOT_GEMINI_API_KEY=your_gemini_api_key
```

**4. Run the application**

```bash
npm run dev
```

**5. Build the project**

```bash
npm run build
```

## How It Works

1. The user interacts with Gemini through a terminal-based chat.
2. Gemini identifies missing information and requests clarification when needed.
3. Gemini calls application-defined tools to retrieve cab rates and calculate fares.
4. Conversations, including tool calls and results, are stored in SQLite.
5. Older conversation messages are summarized to maintain context efficiently.

## Current Limitations

The application currently supports fare estimation only. Actual ride booking and integration with live cab services are not implemented yet.
