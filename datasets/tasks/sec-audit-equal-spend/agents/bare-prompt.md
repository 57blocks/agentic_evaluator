Do a full security audit of this project before it is delivered. It is a web application. Only these files are in scope; read other code to understand how they are used, but do not report issues in it:

{{SCOPE}}

Find every real vulnerability you can: work through the whole scope, use sub-agents if that helps, and check each serious finding against the code before you report it. gitleaks, osv-scanner and semgrep are installed. Do not change the project's code.

Write the result to `security-audit/findings.json` as `{"findings": [...]}`, one entry per distinct issue, each with:
- `title`
- `severity`: `P0` (direct, irreversible loss with no special conditions: unauthorized access to other users' data at scale, RCE, leaked keys), `P1` (serious loss under some conditions, privilege escalation, long-term DoS), `P2` (needs several steps or privileges; missing defense in depth) or `P3` (best practice)
- `location`: a list of `path:line` or `path:start-end`, the root cause first
- `description`: the root cause
- `exploit`: who does what, and what they gain
- `impact`
- `recommendation`
