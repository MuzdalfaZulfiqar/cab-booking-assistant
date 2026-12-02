// initializes the OpenTelemetry SDK and connects the processor and exporter.


import { NodeSDK } from "@opentelemetry/sdk-node";
import { SimpleSpanProcessor } from "@opentelemetry/sdk-trace";

import { FileSpanExporter } from "./observability/fileSpanExporter.js";

// destination for trace data. we are creating our exporter here
const exporter = new FileSpanExporter();

const sdk = new NodeSDK({
  serviceName: "cab-booking-assistant",

  spanProcessors: [

    // connects the exporter to simple processor. The processor receives spans from the SDK and sends them to the exporter.
    new SimpleSpanProcessor({
      exporter,
    }),
  ],
});

export async function shutdownTelemetry(): Promise<void> {
  await sdk.shutdown();
}

// Our application calls `shutdownTelemetry()`.
// `shutdownTelemetry()` calls `sdk.shutdown()`.
// OpenTelemetry SDK shuts down its registered span processors.
// SimpleSpanProcessor shuts down the exporter registered inside it
// Our FileSpanExporter runs its `shutdown()` method.
// Its `shutdown()` calls `forceFlush()`.
// `forceFlush()` waits for pending file writes to finish.
sdk.start();
   