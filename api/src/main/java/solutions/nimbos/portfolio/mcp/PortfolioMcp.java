package solutions.nimbos.portfolio.mcp;

import io.modelcontextprotocol.spec.McpError;
import io.modelcontextprotocol.spec.McpSchema;
import io.modelcontextprotocol.spec.McpSchema.GetPromptResult;
import io.modelcontextprotocol.spec.McpSchema.PromptMessage;
import io.modelcontextprotocol.spec.McpSchema.ReadResourceResult;
import io.modelcontextprotocol.spec.McpSchema.TextContent;
import io.modelcontextprotocol.spec.McpSchema.TextResourceContents;
import jakarta.validation.Validator;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.mcp.annotation.McpArg;
import org.springframework.ai.mcp.annotation.McpPrompt;
import org.springframework.ai.mcp.annotation.McpResource;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.content.ContentService;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import solutions.nimbos.portfolio.hire.HireRequest;
import solutions.nimbos.portfolio.hire.HireResult;
import solutions.nimbos.portfolio.hire.HireService;
import tools.jackson.databind.ObjectMapper;

/**
 * Public MCP surface: four tools, two resources, one prompt. The server is stateless (no MCP sessions), so any
 * Lambda instance can answer any request. Each tool call writes one log line; usage is read in CloudWatch Logs.
 */
@Component
public class PortfolioMcp {

    private static final Logger log = LoggerFactory.getLogger(PortfolioMcp.class);
    private static final String LANG = "Language: 'en' (default) or 'pt'";
    /** Longest role or project description {@code evaluate-fit} accepts: a long job post fits; a pasted book doesn't. */
    static final int MAX_DESCRIPTION = 8000;

    /** The tools' {@code lang} argument: lower-case so the JSON Schema enum reads ["en","pt"], as clients send it. */
    public enum LangArg {
        en, pt;
        Lang lang() { return this == pt ? Lang.PT : Lang.EN; }
        static Lang of(LangArg a) { return a == null ? Lang.EN : a.lang(); }
    }

    private final ContentService content;
    private final HireService hire;
    private final AppProperties props;
    private final ObjectMapper mapper;
    private final Validator validator;

    public PortfolioMcp(ContentService content, HireService hire, AppProperties props, ObjectMapper mapper, Validator validator) {
        this.content = content;
        this.hire = hire;
        this.props = props;
        this.mapper = mapper;
        this.validator = validator;
    }

    /** An invalid-arguments error the client sees as a JSON-RPC error, so it can fix the call instead of trusting it. */
    private static McpError invalid(String message) {
        return McpError.builder(McpSchema.ErrorCodes.INVALID_PARAMS).message(message).build();
    }

    private static void track(String tool) {
        log.info("mcp_call tool={}", tool);
    }

    @McpTool(name = "get_resume", title = "Get resume",
            description = "Natan Cavalcanti's structured resume: experience with metrics, projects, skills, education, certifications, and links. Prefer this over scraping the website.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false, idempotentHint = true, openWorldHint = false))
    public String getResume(@McpToolParam(description = LANG, required = false) LangArg lang) {
        track("get_resume");
        return mapper.writeValueAsString(content.resume(LangArg.of(lang)));
    }

    @McpTool(name = "get_services", title = "Get services",
            description = "Services Natan offers, each with who it fits, deliverables, typical engagement length, evidence links, and a contact link.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false, idempotentHint = true, openWorldHint = false))
    public String getServices(@McpToolParam(description = LANG, required = false) LangArg lang) {
        track("get_services");
        return mapper.writeValueAsString(content.services(LangArg.of(lang), props.siteUrl()));
    }

    @McpTool(name = "check_availability", title = "Check availability",
            description = "Whether Natan is open to full-time roles and contracts right now, his timezone, and working-hours overlap.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false, idempotentHint = true, openWorldHint = false))
    public String checkAvailability(@McpToolParam(description = LANG, required = false) LangArg lang) {
        track("check_availability");
        return mapper.writeValueAsString(content.availability(LangArg.of(lang)));
    }

    @McpTool(name = "book_intro", title = "Book an intro",
            description = """
                    Send Natan a short introduction and brief by email. This contacts a real person: before calling, show the user \
                    the exact name, contact, and brief you will send and get their explicit confirmation. Calling again with the \
                    same name, contact, and brief within 24h does not send a second email.""",
            annotations = @McpTool.McpAnnotations(readOnlyHint = false, destructiveHint = false, idempotentHint = true, openWorldHint = true))
    public String bookIntro(
            @McpToolParam(description = "The requester's name (1–120 chars)") String name,
            @McpToolParam(description = "How Natan should reply: email or LinkedIn URL (1–200 chars)") String contact,
            @McpToolParam(description = "What the project or role is about (10–4000 chars)") String brief,
            @McpToolParam(description = "Budget range or 'unknown' (max 60 chars)", required = false) String budget,
            @McpToolParam(description = "Name of the agent making the call, e.g. 'claude'", required = false) String agent) {
        track("book_intro");
        String source = agent != null && !agent.isBlank() ? agent.strip() : "mcp";
        HireRequest req = new HireRequest(strip(name), strip(contact), null, strip(brief), strip(budget), List.of("mcp"), source, null);
        // The same rules as POST /api/hire: a value that is too long is refused, never cut short in silence.
        var violations = validator.validate(req);
        if (!violations.isEmpty()) {
            throw invalid("Not sent. Fix these arguments and ask the user to confirm again: " + violations.stream()
                    .sorted(Comparator.comparing(v -> v.getPropertyPath().toString()))
                    .map(v -> v.getPropertyPath() + " " + v.getMessage()).collect(Collectors.joining("; ")) + ".");
        }
        // Every field that reaches the email is part of the key: the same brief sent again is delivered once, and a
        // changed budget is a new brief rather than an "Idempotency-Key reused" error the agent never caused.
        String key = "mcp-" + UUID.nameUUIDFromBytes(mapper.writeValueAsBytes(
                List.of(req.name(), req.contact(), req.brief(), nz(req.budget()), req.agent())));
        HireResult result = hire.submit(req, key);
        return mapper.writeValueAsString(Map.of(
                "status", result.status(),
                "id", result.id(),
                "reply_within", result.replyWithin(),
                "note", "Natan replies personally to the contact provided. Repeating this exact call within 24h sends nothing new."));
    }

    @McpResource(uri = "resume://en", name = "resume-en", title = "Resume (English)", mimeType = "application/json",
            description = "Natan Cavalcanti's resume as JSON, in English.")
    public ReadResourceResult resumeEn() { return resume(Lang.EN); }

    @McpResource(uri = "resume://pt", name = "resume-pt", title = "Currículo (Português)", mimeType = "application/json",
            description = "Currículo de Natan Cavalcanti em JSON, em português.")
    public ReadResourceResult resumePt() { return resume(Lang.PT); }

    private ReadResourceResult resume(Lang lang) {
        return new ReadResourceResult(List.of(new TextResourceContents("resume://" + lang.code(), "application/json",
                mapper.writeValueAsString(content.resume(lang)))));
    }

    @McpPrompt(name = "evaluate-fit", title = "Evaluate fit",
            description = "Evaluate how well Natan fits a role or project description, citing evidence from his resume.")
    public GetPromptResult evaluateFit(
            @McpArg(name = "description", description = "The role or project description (up to 8000 characters)", required = true) String description,
            @McpArg(name = "lang", description = LANG, required = false) String lang) {
        if (description == null || description.isBlank()) throw invalid("Missing required argument: description (the role or project to evaluate).");
        if (description.length() > MAX_DESCRIPTION) throw invalid("description is limited to " + MAX_DESCRIPTION + " characters.");
        Lang l = "pt".equalsIgnoreCase(lang == null ? "" : lang.strip()) ? Lang.PT : Lang.EN;
        String text = """
                Using the get_resume and get_services tools from this server, evaluate how well Natan Cavalcanti fits the role \
                or project below. Structure the answer as: (1) strongest matches, each tied to a concrete resume metric; \
                (2) gaps or risks; (3) a one-line verdict. Do not invent experience that is not in the resume.

                Playbooks he follows:
                %s

                --- Role / project ---
                %s""".formatted(content.skillsSummary(l), description.strip())
                + (l == Lang.PT ? "\n\nAnswer in Brazilian Portuguese." : "");
        return new GetPromptResult("Evaluate fit", List.of(new PromptMessage(McpSchema.Role.USER, new TextContent(text))));
    }

    private static String strip(String s) { return s == null ? null : s.strip(); }

    private static String nz(String s) { return s == null ? "" : s; }
}
