# Editorial preview for macOS

This experimental branch changes the token contract of the upstream README.
Build from a checkout on the Mac. Do not mix the original helper with this server.

```sh
npm ci
npm run build
npm test -- --runInBand
npm run build-helper
```

Register the compiled server in a separate MCP client profile or under a separate
name while evaluating. Point the command to Node and the argument to the absolute
path of build/index.js. Restart the client. Before testing, run ulysses_get_version,
then ulysses_authorize with your appname. Approve only if you intend to grant
Ulysses library access, including writes. Authorization is shared by clients
running this helper under the same macOS user. The Swift helper stores the
token in Keychain. No access_token argument is needed. Revoke in Ulysses
and remove the com.ulysses-mcp.editorial item in Keychain to reset access.
A rebuilt ad-hoc signed binary may require renewed permission.

## Safe trial

Use a disposable group and a new sheet containing only plain text. Check that
new-group and new-sheet return targetId. Pass index as the string "0" to
insert at the top. Read the sheet with text "YES" and retain its changeToken.

- ulysses_replace_text, ulysses_insert_after and ulysses_replace_paragraph take
  id, changeToken, match and text. Matches must be unique and literal.
- ulysses_update_link accepts a simple inline Markdown destination in match
  and a new HTTP(S) URL in text. Reference links are not supported.
- ulysses_update_sheet takes id, changeToken and text.
- The default mode preview returns proposed Markdown without writing.
  With mode revision and targetGroup, a new sheet is created and read back.
  The original remains intact. Metadata, attachments, glue and history are not
  duplicated. Check verified before relying on the result.
- Experimental mode focused is disabled unless ULYSSES_ENABLE_AX=1. It requires
  Accessibility permission for the helper and an already focused plain Ulysses
  editor. Do not use on production content. macOS editor identity cannot be
  proven via the callback ID. A local confirmation and exact original text are
  required. Check the visible sheet before approving. Rich text is unsupported.
- ulysses_search_text takes group and query. It returns one excerpt per matching
  direct sheet. ulysses_export_markdown takes group and writes a new .md under
  ~/Documents/Ulysses Exports or ULYSSES_EXPORT_DIR. Both omit material sheets
  by default. Set includeMaterial to true to include them. No subgroups are read
  for export. The export assembles Markdown, not Ulysses export styles.
- After timeouts or failed verification, inspect the group before retrying.
  Ulysses may already have applied a write. No automatic retries or rollback.

Testing on this branch covers simulated callbacks and isolated Markdown files.
Run a real round trip with the native helper before replacing an existing setup.
