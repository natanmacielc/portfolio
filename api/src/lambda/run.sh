#!/bin/sh
# Started by the Lambda Web Adapter (AWS_LAMBDA_EXEC_WRAPPER=/opt/bootstrap), which proxies each invocation to
# localhost:$AWS_LWA_PORT. SnapStart snapshots the JVM after the readiness check passes, so Spring's startup cost is
# paid once per published version, not per cold start.
exec java -XX:+UseSerialGC -XX:MaxRAMPercentage=75 -jar "$LAMBDA_TASK_ROOT/app.jar" --server.port="${AWS_LWA_PORT:-8080}"
