// Build classpath only: the Boot plugin pulls commons-compress 1.27.1 → commons-lang3 3.16.0 (GHSA-j288-q9x7-2f5v).
// Not reachable at build time, but the bump is free; drop it once the plugin ships a newer commons-compress.
buildscript { dependencies { constraints { classpath("org.apache.commons:commons-lang3:3.22.0") } } }

plugins {
    java
    id("org.springframework.boot") version "4.2.0"
    id("io.spring.dependency-management") version "1.1.7"
}

group = "solutions.nimbos"
// In CI the commit goes into the version (1.0.0+abc1234), so /api/health tells which build is live: the deploy's
// smoke test checks it before publishing the site.
version = "1.0.0" + (providers.environmentVariable("GITHUB_SHA").orNull?.let { "+" + it.take(7) } ?: "")

java {
    toolchain { languageVersion = JavaLanguageVersion.of(25) }
}

repositories { mavenCentral() }

extra["springAiVersion"] = "2.1.0"
extra["awsSdkVersion"] = "2.60.1"
// Spring Boot 4.2.0 manages Tomcat 11.0.27, which has critical CVEs (CVE-2026-116561, CVE-2026-118028) fixed in
// 11.0.29; Grype fails the build on them. Remove this once Spring Boot manages 11.0.29 or later.
extra["tomcat.version"] = "11.0.30"

dependencyManagement {
    imports {
        mavenBom("org.springframework.ai:spring-ai-bom:${property("springAiVersion")}")
        mavenBom("software.amazon.awssdk:bom:${property("awsSdkVersion")}")
    }
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    implementation("org.springframework.boot:spring-boot-starter-restclient")
    implementation("org.springframework.ai:spring-ai-starter-mcp-server-webmvc")
    implementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.3.0")
    implementation("com.bucket4j:bucket4j_jdk17-core:8.23.0")
    // Secrets come from SSM Parameter Store at startup (see SsmParameters); the JDK HTTP client keeps the jar small.
    implementation("software.amazon.awssdk:ssm") {
        exclude(group = "software.amazon.awssdk", module = "apache-client")
        exclude(group = "software.amazon.awssdk", module = "netty-nio-client")
    }
    implementation("software.amazon.awssdk:url-connection-client")
    // Holodeck session state and traces (conditional writes hold its daily cap across Lambda instances).
    implementation("software.amazon.awssdk:s3") {
        exclude(group = "software.amazon.awssdk", module = "apache-client")
        exclude(group = "software.amazon.awssdk", module = "netty-nio-client")
    }
    // Ask Natan (feature-flagged, off by default): the official Anthropic Java SDK.
    implementation("com.anthropic:anthropic-java:3.22.0")
    // Holodeck (feature-flagged, off by default): validates every agent tool call against content/holodeck's schema.
    // Already on the classpath through the MCP SDK; declared so the version can't move under SceneOps.
    implementation("com.networknt:json-schema-validator:3.0.9")

    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

// content/ is the single source of truth shared with the website: profile JSON for every endpoint,
// plus case studies, blog posts and evals for Ask Natan's retrieval.
val copyContent by tasks.registering(Copy::class) {
    from(rootProject.layout.projectDirectory.dir("../content")) {
        include("profile/**", "work/**", "blog/**", "evals/**", "holodeck/**")
    }
    into(layout.buildDirectory.dir("generated-resources/content"))
}
sourceSets.main { resources.srcDir(copyContent.map { layout.buildDirectory.dir("generated-resources").get() }) }
tasks.processResources { dependsOn(copyContent) }

// build-info.properties → BuildProperties, so /api/health and OpenAPI report the real version.
springBoot { buildInfo() }

// The Lambda package: the boot jar plus run.sh, which the Lambda Web Adapter layer starts (handler = run.sh).
val lambdaZip by tasks.registering(Zip::class) {
    archiveFileName = "lambda.zip"
    destinationDirectory = layout.buildDirectory.dir("dist")
    from(tasks.bootJar) { rename { "app.jar" } }
    from("src/lambda") { filePermissions { unix("rwxr-xr-x") } }
}

tasks.withType<JavaCompile> { options.compilerArgs.add("-parameters") }
tasks.test {
    useJUnitPlatform()
    // `-Pmcp.contract.update=true` rewrites src/test/resources/mcp-contract.json (see McpContractTest).
    systemProperty("mcp.contract.update", providers.gradleProperty("mcp.contract.update").getOrElse("false"))
}
