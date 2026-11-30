# Cab Booking Assistant

A simple cab fare assistant built with TypeScript and Google's Gemini API. It asks for trip details, shows available cab rates, and calculates the estimated fare. It also saves conversations and summarizes older messages to remember previous discussions.

## Features

- Chat with Gemini.
- Get available cab rates.
- Calculate trip fares.
- Ask questions when trip details are missing.
- Save conversations in SQLite.
- Summarize older messages to keep track of conversations.

## Technologies Used

- TypeScript
- Node.js
- Gemini API
- SQLite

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

**3. Create a `.env` file**

```env
CHATBOT_GEMINI_API_KEY=your_gemini_api_key
```

**4. Run the project**

```bash
npm run dev
```

**To build the project:**

```bash
npm run build
```

## How It Works

1. The user chats with the assistant.
2. Gemini asks for any missing trip details.
3. The assistant gets cab rates and calculates the fare.
4. Conversations are saved in the database.
5. Older messages are summarized to help the assistant remember previous discussions.

## Note

The project currently calculates estimated fares. Actual ride booking is not supported yet.
