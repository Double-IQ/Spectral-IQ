# Integration fixture

The integration test starts a temporary local HTTP server and serves its own test page. It does not depend on a third-party website or make external network requests. The Playwright runner must load the page, complete a button interaction, assert the updated text, and write screenshot plus JSON/Markdown evidence files.