## What and why

<!-- One or two sentences. For content changes, the CI job summary shows the semantic diff of content/. -->

## Checklist

- [ ] Content: EN and PT changed together, `npm run content:check` passes
- [ ] MCP: `api/src/test/resources/mcp-contract.json` unchanged, or the change is intended and backwards compatible
      (no tool or required argument removed)
- [ ] Infra/IAM: no new permission, or it is explained here
- [ ] Rollback: revert this pull request (and re-run the last green deploy if the site or API is affected)
