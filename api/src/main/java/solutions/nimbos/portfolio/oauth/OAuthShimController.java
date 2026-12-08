package solutions.nimbos.portfolio.oauth;

import io.swagger.v3.oas.annotations.Hidden;
import java.net.URI;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.UriComponentsBuilder;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.web.ApiException;
import solutions.nimbos.portfolio.web.GlobalLimits;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The MCP server needs no auth. Some clients still insist on an OAuth handshake, so this shim
 * advertises RFC 8414 / RFC 9728 metadata, accepts dynamic client registration (RFC 7591),
 * and auto-approves. The issued token grants nothing: every tool is public.
 * <p>Nothing is stored: the client_id carries its own redirect URIs, signed with HMAC-SHA256, so
 * {@code /oauth/authorize} only redirects to URIs registered for that client_id.
 * <p>Registration is open and authorization auto-approves, so a client_id alone would let anyone turn
 * {@code /oauth/authorize} into a redirect to any site of theirs (a phishing link on this domain). Redirect URIs are
 * therefore limited to the callback hosts of known MCP clients ({@code app.oauth.redirect-hosts}) and loopback, and
 * the check runs again at authorization time, so ids issued before a host was removed stop working.
 */
@Hidden
@RestController
public class OAuthShimController {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final Set<String> LOOPBACK = Set.of("localhost", "127.0.0.1", "[::1]");
    private final AppProperties props;
    private final ObjectMapper mapper;
    private final byte[] key;
    private final Set<String> trustedHosts;
    private final GlobalLimits limits;

    public OAuthShimController(AppProperties props, ObjectMapper mapper, GlobalLimits limits) {
        this.limits = limits;
        this.props = props;
        this.mapper = mapper;
        this.key = Keys.derive(props, "oauth-client-id");
        this.trustedHosts = props.oauth().redirectHosts().stream().map(h -> h.trim().toLowerCase(Locale.ROOT))
                .filter(h -> !h.isEmpty()).collect(Collectors.toUnmodifiableSet());
    }

    @GetMapping("/.well-known/oauth-authorization-server")
    public Map<String, Object> metadata() {
        String base = props.siteUrl();
        return Map.of("issuer", base, "authorization_endpoint", base + "/oauth/authorize", "token_endpoint", base + "/oauth/token",
                "registration_endpoint", base + "/oauth/register", "response_types_supported", List.of("code"),
                "grant_types_supported", List.of("authorization_code", "refresh_token"), "code_challenge_methods_supported", List.of("S256"),
                "token_endpoint_auth_methods_supported", List.of("none"), "scopes_supported", List.of("public"));
    }

    @GetMapping({"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp"})
    public Map<String, Object> protectedResource() {
        return Map.of("resource", props.siteUrl() + "/api/mcp", "authorization_servers", List.of(props.siteUrl()),
                "scopes_supported", List.of("public"), "resource_documentation", props.siteUrl() + "/developers");
    }

    @PostMapping(value = "/oauth/register", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> register(@RequestBody JsonNode body) {
        List<String> uris = new ArrayList<>();
        body.path("redirect_uris").forEach(u -> uris.add(u.asString()));
        if (uris.isEmpty() || uris.size() > 5 || uris.stream().anyMatch(u -> !allowedRedirect(u))) {
            throw ApiException.badRequest("redirect_uris must be 1–5 URIs: https on a known MCP client's callback host, or loopback.");
        }
        limits.acquire(GlobalLimits.REGISTER);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("client_id", clientId(uris), "redirect_uris", uris,
                "token_endpoint_auth_method", "none", "grant_types", List.of("authorization_code", "refresh_token"),
                "client_id_issued_at", System.currentTimeMillis() / 1000));
    }

    @GetMapping("/oauth/authorize")
    public ResponseEntity<Void> authorize(@RequestParam("client_id") String clientId, @RequestParam("redirect_uri") String redirectUri,
                                          @RequestParam(value = "state", required = false) String state) {
        if (!redirectUris(clientId).contains(redirectUri) || !allowedRedirect(redirectUri)) throw ApiException.badRequest("redirect_uri is not registered for this client_id.");
        UriComponentsBuilder target = UriComponentsBuilder.fromUriString(redirectUri).queryParam("code", "public-" + UUID.randomUUID());
        if (state != null) target.queryParam("state", state);
        return ResponseEntity.status(HttpStatus.FOUND).location(URI.create(target.encode().build().toUriString())).build();
    }

    @PostMapping("/oauth/token")
    public Map<String, Object> token() {
        return Map.of("access_token", "public-" + UUID.randomUUID(), "token_type", "Bearer", "expires_in", 31_536_000,
                "refresh_token", "public-" + UUID.randomUUID(), "scope", "public");
    }

    /** {@code public.<base64url(json uris)>.<base64url(hmac)>} */
    String clientId(List<String> uris) {
        byte[] payload = mapper.writeValueAsBytes(uris);
        return "public." + B64.encodeToString(payload) + "." + B64.encodeToString(Keys.hmac(key, payload));
    }

    /** The URIs signed into {@code clientId}, or none if it is malformed or was not issued by this server. */
    List<String> redirectUris(String clientId) {
        String[] parts = clientId.split("\\.");
        if (parts.length != 3 || !parts[0].equals("public")) return List.of();
        try {
            byte[] payload = Base64.getUrlDecoder().decode(parts[1]);
            if (!MessageDigest.isEqual(Keys.hmac(key, payload), Base64.getUrlDecoder().decode(parts[2]))) return List.of();
            return List.of(mapper.readValue(payload, String[].class));
        } catch (IllegalArgumentException | tools.jackson.core.JacksonException e) {
            return List.of();
        }
    }

    /** https on a trusted callback host, or http(s) on loopback (CLI and desktop clients listen there). */
    boolean allowedRedirect(String uri) {
        try {
            URI u = URI.create(uri);
            String host = u.getHost() == null ? null : u.getHost().toLowerCase(Locale.ROOT);
            if (host == null || u.getRawUserInfo() != null || u.getRawFragment() != null) return false;
            if (LOOPBACK.contains(host)) return "http".equals(u.getScheme()) || "https".equals(u.getScheme());
            return "https".equals(u.getScheme()) && trustedHosts.contains(host);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
