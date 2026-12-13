package solutions.nimbos.portfolio.mcp;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import solutions.nimbos.portfolio.hire.Mailer;

/**
 * The one Spring context McpAgentLiveEval and McpAgentHarnessTest share, so CI checks the exact context the paid run
 * uses. No email can leave it: a counting fake Mailer is {@code @Primary}, and Resend gets no API key and no owner
 * address (so even the real Mailer bean would only log).
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "app.limits.writes-per-hour=1000", "app.resend.api-key=", "app.owner-email="})
@Import(AgentEvalContext.CountingMail.class)
@interface AgentEvalContext {

    /** Counts what book_intro would email. It never sends anything. */
    @TestConfiguration(proxyBeanMethods = false)
    class CountingMail {
        static final AtomicInteger DELIVERED = new AtomicInteger();

        static final class Counting implements Mailer {
            @Override public void send(String subject, String text, String replyTo, String idempotencyKey) { DELIVERED.incrementAndGet(); }
        }

        @Bean @Primary Mailer countingMailer() { return new Counting(); }
    }
}
