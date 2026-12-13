package solutions.nimbos.portfolio.holodeck;

import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Wraps a model and adds up every reply's usage, so a run's cost includes calls made by a stage that later failed
 * (a self-check answer outside its schema is still paid for).
 */
final class Metered implements HolodeckModel {

    private final HolodeckModel model;
    private final AtomicReference<Usage> total = new AtomicReference<>(Usage.NONE);
    private final AtomicInteger calls = new AtomicInteger();

    Metered(HolodeckModel model) {
        this.model = model;
    }

    @Override
    public Message create(MessageCreateParams params) {
        Message reply = model.create(params);
        calls.incrementAndGet();
        total.accumulateAndGet(Usage.of(reply), Usage::plus);
        return reply;
    }

    Usage usage() { return total.get(); }

    int calls() { return calls.get(); }
}
