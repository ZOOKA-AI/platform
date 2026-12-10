# Command Center owner approval

1. In the owner command channel, send `/approve <action>` for the intended `/deploy` or `/repair` action.
2. The Command Center replies with a single-use token in the form `AP-XXXXXX`. It expires after 30 minutes and is bound to the requested action.
3. Resend the intended action with that token in the owner command channel. Issuing the token does not execute the action.
4. If the token expires, request a new one for the same action. If the execution result is uncertain, check the Command Center history before authorizing another attempt.

Keep approval tokens in the owner command channel. Do not copy them into GitHub issues, logs, or shared chats.
