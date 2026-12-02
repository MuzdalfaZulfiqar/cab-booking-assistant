// gives application code access to a tracer.


import {
  trace,
  SpanStatusCode,
  type Span,
  type Attributes,
} from "@opentelemetry/api";

export const tracer = trace.getTracer("cab-booking-assistant");

export async function withSpan<T>(
  name: string,
  operation: (span: Span) => Promise<T> | T,
  attributes: Attributes = {},
): Promise<T> {

    // start a span with the given name and attributes. and open telemetry will automatically handle the creation ahd generating info such as traceId, spanId, and parentSpanId. The span is used to measure the duration of the operation and record any relevant information.
  return tracer.startActiveSpan(name, 
    async (span) => {
    // The callback receives the newly created span object.
    span.setAttributes(attributes);

    try {

        // execute the operation and return its result. 
        // If the operation throws an error,
        //  it will be caught in the catch block.
      return await operation(span);
    } catch (error) {
      const exception =
        error instanceof Error ? error : new Error(String(error));

      span.recordException(exception);

        //   0 = UNSET — no status was explicitly assigned.
        // 1 = OK — explicitly marked successful.
        // 2 = ERROR — explicitly marked as failed.
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: exception.message,
      });

      throw error;
    } finally {
        // Ends the span whether the operation succeeded or failed. This lets OpenTelemetry calculate its duration
      span.end();
    }
  });
}
