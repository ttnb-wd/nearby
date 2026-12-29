package online.nearby.drive;

// This short-lived receipt authorizes exactly one activity's one SDK call.
// Use monotonic time. A phone clock change must never extend a grant.
final class Permit {
    final int remaining, today;
    private final long requested;
    private boolean consumed;

    Permit(long requested, int remaining, int today) {
        this.requested = requested;
        this.remaining = remaining;
        this.today = today;
    }

    synchronized boolean take(long now, boolean visible, boolean precise) {
        if (consumed) return false;
        consumed = true;
        return visible && precise && requested >= 0 && now >= requested && now - requested < 15000
            && remaining >= 0 && remaining < 1000 && today >= 0 && today <= Math.min(31, remaining);
    }
}
