package solutions.nimbos.portfolio.mcp;

import io.modelcontextprotocol.spec.McpError;
import io.modelcontextprotocol.spec.McpSchema;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.core.JsonGenerator;
import tools.jackson.databind.JacksonModule;
import tools.jackson.databind.SerializationContext;
import tools.jackson.databind.ValueSerializer;
import tools.jackson.databind.module.SimpleModule;

/**
 * The MCP transport answers a malformed request by putting an {@link McpError} (an exception) in the response body.
 * Serialized as a bean, that is the whole exception: stack trace, framework classes and the JVM version. This writes
 * it as the JSON-RPC error object the protocol defines instead, and nothing else.
 */
@Configuration
class McpErrorJson {

    @Bean
    JacksonModule mcpErrorModule() {
        return new SimpleModule("mcp-error").addSerializer(McpError.class, new ValueSerializer<>() {
            @Override
            public void serialize(McpError e, JsonGenerator g, SerializationContext ctx) {
                McpSchema.JSONRPCResponse.JSONRPCError err = e.getJsonRpcError();
                int code = err != null ? err.code() : McpSchema.ErrorCodes.INTERNAL_ERROR;
                String message = code == McpSchema.ErrorCodes.INVALID_REQUEST
                        ? "Invalid request: send one JSON-RPC 2.0 message (not a batch) as JSON."
                        : err != null && err.message() != null ? err.message() : "Internal error";
                g.writeStartObject();
                g.writeStringProperty("jsonrpc", McpSchema.JSONRPC_VERSION);
                g.writeNullProperty("id");
                g.writeName("error");
                g.writeStartObject();
                g.writeNumberProperty("code", code);
                g.writeStringProperty("message", message);
                g.writeEndObject();
                g.writeEndObject();
            }
        });
    }
}
