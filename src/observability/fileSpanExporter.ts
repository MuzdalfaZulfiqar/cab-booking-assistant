//  this file will receives completed spans and writes them to logs/traces.jsonl
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { ExportResultCode } from "@opentelemetry/core"; // tells OpenTelemetry whether exporting succeeded or failed.

import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";

export class FileSpanExporter implements SpanExporter {
  private readonly filePath = "logs/traces.jsonl";

  private writeQueue: Promise<void> = Promise.resolve();
  export(
    spans: ReadableSpan[],
    resultCallback: (result: { code: ExportResultCode; error?: Error }) => void,
  ): void {
    if (spans.length === 0) {
      resultCallback({
        code: ExportResultCode.SUCCESS,
      });
      return;
    }
    const records = spans.map((span) => {
      // startTime[0]: seconds.
      // startTime[1]: additional nanoseconds.

      const startTimeMs =
        span.startTime[0] * 1000 + span.startTime[1] / 1_000_000;

      const endTimeMs = span.endTime[0] * 1000 + span.endTime[1] / 1_000_000;

      // console.log("Span Data : ", span);
      return {
        // The exporter uses spanContext() specifically when it needs the trace and span IDs
        traceId: span.spanContext().traceId,
        spanId: span.spanContext().spanId,
        parentSpanId: span.parentSpanContext?.spanId ?? null,

        name: span.name,
        kind: span.kind,

        startTime: new Date(startTimeMs).toISOString(),
        endTime: new Date(endTimeMs).toISOString(),

        durationMs: endTimeMs - startTimeMs,

        //status tells us whether an operation was successful, failed, or has not been explicitly classified.
        status: span.status,
        attributes: span.attributes ,
        events: span.events,
      };
    });

    // converts each span into a JSON string and places each record on a separate line
    const content =
      records.map((record) => JSON.stringify(record)).join("\n") + "\n";

    const writePromise = this.writeQueue.then(async () => {
      await mkdir(dirname(this.filePath), {
        recursive: true,
      });

      await appendFile(this.filePath, content, "utf8");
    });

    this.writeQueue = writePromise.catch(() => {});
    writePromise.then(
      () => {
        resultCallback({
          code: ExportResultCode.SUCCESS,
        });
      },
      (error: unknown) => {
        resultCallback({
          code: ExportResultCode.FAILED,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      },
    );
  }

  async forceFlush(): Promise<void> {
    await this.writeQueue;
  }

  async shutdown(): Promise<void> {
    await this.forceFlush();
  }
}
