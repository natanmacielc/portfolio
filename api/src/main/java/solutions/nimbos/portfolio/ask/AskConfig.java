package solutions.nimbos.portfolio.ask;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.content.ContentService;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Wires Ask Natan only when {@code app.ask.enabled=true}. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "app.ask", name = "enabled", havingValue = "true")
class AskConfig {

    @Bean
    AnswerModel answerModel(AskProperties props) {
        return new ClaudeAnswerModel(props);
    }

    @Bean
    Corpus askCorpus(ContentService content) {
        return new Corpus(content);
    }

    @Bean
    AskService askService(Corpus corpus, AnswerModel model, AskProperties props, AppProperties app) {
        return new AskService(corpus, model, props, Keys.derive(app, "ask-answer"));
    }
}
