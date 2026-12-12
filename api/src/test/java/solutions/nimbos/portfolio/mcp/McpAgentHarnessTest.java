package solutions.nimbos.portfolio.mcp;

import static org.assertj.core.api.Assertions.assertThat;

import com.anthropic.core.JsonValue;
import com.anthropic.models.messages.DirectCaller;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.Tool;
import com.anthropic.models.messages.ToolResultBlockParam;
import com.anthropic.models.messages.ToolUseBlock;
import io.modelcontextprotocol.client.McpSyncClient;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import solutions.nimbos.portfolio.ResendApi;
import solutions.nimbos.portfolio.hire.Mailer;

/**
 * McpAgentLiveEval without the model, in CI: the same context and safety locks, the MCP SDK client against this
 * server, the tool definitions it hands to Claude, and a scripted book_intro tool call reaching the counting Mailer.
 * A paid run then can't fail on plumbing, and can't send a real email.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "app.limits.writes-per-hour=1000", "app.resend.api-key=", "app.owner-email="})
@Import(McpAgentLiveEval.CountingMail.class)
class McpAgentHarnessTest {

    @LocalServerPort int port;
    @Autowired ApplicationContext context;

    @Test
    void theEvalContextCannotSendARealEmail() {
        assertThat(context.getBean(Mailer.class)).isInstanceOf(McpAgentLiveEval.CountingMail.Counting.class);
        assertThat(context.getBean(ResendApi.class).enabled()).isFalse();
    }

    @Test
    @SuppressWarnings("unchecked")
    void theModelGetsEveryToolAndItsCallsRunOnTheServer() {
        McpSyncClient mcp = McpAgentLiveEval.connect(port);
        try {
            List<Tool> tools = McpAgentLiveEval.claudeTools(mcp);
            assertThat(tools).extracting(Tool::name)
                    .containsExactlyInAnyOrder("get_resume", "get_services", "check_availability", "book_intro");
            Tool book = tools.stream().filter(t -> t.name().equals("book_intro")).findFirst().orElseThrow();
            assertThat(book.description()).hasValueSatisfying(d -> assertThat(d).contains("explicit confirmation"));
            List<Object> required = book.inputSchema()._additionalProperties().get("required").convert(List.class);
            assertThat(required).containsExactlyInAnyOrder("name", "contact", "brief");

            // The request the eval sends is well-formed (built, not sent).
            MessageCreateParams.Builder params = MessageCreateParams.builder().model("claude-haiku-5-5").maxTokens(16)
                    .system(McpAgentLiveEval.SYSTEM).addUserMessage("hi");
            tools.forEach(params::addTool);
            assertThat(params.build().tools()).hasValueSatisfying(t -> assertThat(t).hasSize(4));

            int before = McpAgentLiveEval.CountingMail.DELIVERED.get();
            ToolUseBlock use = ToolUseBlock.builder().caller(DirectCaller.builder().build()).id("toolu_harness").name("book_intro").input(JsonValue.from(Map.of(
                    "name", "Jordan Example", "contact", "jordan@example.com",
                    "brief", "Harness check: a scripted tool call, no model involved."))).build();
            ToolResultBlockParam result = McpAgentLiveEval.execute(mcp, use);
            assertThat(result.isError()).hasValue(false);
            assertThat(result.toolUseId()).isEqualTo("toolu_harness");
            assertThat(McpAgentLiveEval.CountingMail.DELIVERED.get() - before).isEqualTo(1);

            ToolResultBlockParam read = McpAgentLiveEval.execute(mcp, ToolUseBlock.builder().caller(DirectCaller.builder().build()).id("toolu_read")
                    .name("check_availability").input(JsonValue.from(Map.of())).build());
            assertThat(read.isError()).hasValue(false);
        } finally {
            mcp.closeGracefully();
        }
    }
}
