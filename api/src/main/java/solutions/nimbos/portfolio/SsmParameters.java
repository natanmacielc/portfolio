package solutions.nimbos.portfolio;

import java.util.HashMap;
import java.util.Map;
import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.services.ssm.SsmClient;

/**
 * Loads every parameter under {@code APP_SSM_PATH} (e.g. {@code /nimbos/api/}) into the environment, named after the
 * last path segment: {@code /nimbos/api/RESEND_API_KEY} becomes {@code RESEND_API_KEY}, which application.yml already
 * reads. Secrets stay out of the CloudFormation template and the Lambda configuration. With SnapStart this runs once,
 * while the snapshot is taken. Does nothing when {@code APP_SSM_PATH} is unset (local runs, tests).
 */
public class SsmParameters implements EnvironmentPostProcessor {

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment env, SpringApplication app) {
        String path = env.getProperty("APP_SSM_PATH");
        if (path == null || path.isBlank()) return;
        Map<String, Object> values = new HashMap<>();
        try (SsmClient ssm = SsmClient.builder().httpClient(UrlConnectionHttpClient.create()).build()) {
            ssm.getParametersByPathPaginator(r -> r.path(path).withDecryption(true)).stream()
                    .flatMap(page -> page.parameters().stream())
                    .forEach(p -> values.put(p.name().substring(p.name().lastIndexOf('/') + 1), p.value()));
        }
        env.getPropertySources().addFirst(new MapPropertySource("ssm:" + path, values));
    }
}
