# Application agent instructions

Before working on Azure infrastructure or deployment, read the canonical [agent-platform operating procedure](https://github.com/ralphkink/agent-platform/blob/main/docs/agent-operating-procedure.md) using only the AI harness's built-in GitHub integration. The repository may be private.

- Use `ralphkink/agent-platform` to create GitHub project repositories and give them suitable permissions to provision Azure resources themselves through their own GitHub Actions workflows. The platform bootstraps each repository, its dedicated resource group, deployment identity, federation, and Azure role assignments. Submit project manifests and permission changes in the platform repository; do not ask the user to perform routine repository creation or Azure role assignment manually.
- After bootstrap, create and maintain application infrastructure definitions and deployment workflows in the project repository. That repository provisions and manages its own Azure resources inside its assigned resource group using its deployment identity. Use `agent-platform` for additional permissions, additional resource groups, or shared/subscription-level changes.
- Keep AGENTS.md and CLAUDE.md identical unless a specific, documented agent requirement makes a difference necessary.
- Use only the AI harness's built-in GitHub integration for agent operations: reading and editing files, committing changes, managing pull requests, and inspecting or triggering supported workflow events. The built-in GitHub integration is the GitHub access that the harness itself provides (for example in ChatGPT, Claude, or Codex), whatever the harness calls it: connector, plugin, app, or integration. Access through the harness's own hosted environment counts as part of it. Do not rely on tools or credentials on the user's local machine, such as a locally installed git, gh, az, PowerShell, or shell scripts. Do not use the computer-use skill, browser automation, direct network/API calls outside the integration, or any other connector.
- Commands required for provisioning, permissions, builds, deployment, and verification must execute inside GitHub Actions workflows. CLI tools running on GitHub-hosted runners are allowed; the agent must not execute those commands locally or in its own execution environment.
- Perform application Azure operations through GitHub Actions in the configured subscription.
- Route DNS record changes for `mayerl-kink.com`, `ralphkink.com`, `astro-geeks.com`, and future DNS zones granted to the platform through GitHub Actions in `ralphkink/agent-platform`. The platform has permission to manage these zones across Azure subscriptions. See the shared operating procedure for the DNS exception.
- Deploy this application through this repository's Actions workflow using its assigned deployment identity.
- Keep the platform GitHub App private key out of this repository.
- Preserve application code when retrying provisioning.
- Read workflow logs, fix failures, and verify the deployed application before reporting completion.
- Follow the user's authorized scope and this repository's branch rules.

If the platform procedure cannot be read, report the access problem before infrastructure work. Source development can continue using these instructions and the application's README.

## UI conventions for interactive and AI features

The owner asked that every future interactive or AI feature follows these patterns, as the AI assistant does
(`src/ui/components/AssistantPanel.tsx`):

- **Context:** the text selected in the editor is the default context of a request. Without a selection, the feature
  is in insert mode: the answer is inserted at the cursor, and the context selector shows it (e.g. "Insert (line 5)",
  as it shows "Selection (2 lines)"). The user can override the choice (e.g. Selection or Insert / Document / New
  pattern); the override ends when the selection changes (moving the cursor keeps it). An answer about a selection
  replaces only the selection, and an insertion only adds text, each as one undoable edit.
- **Prompt fields:** Enter (Return) submits; Shift+Enter adds a new line. Ignore Enter while an input method is
  composing (`isComposing`), and set `enterKeyHint="send"` for on-screen keyboards.
- **Panels:** interactive tools open as tabs in the dock (`src/ui/components/Dock.tsx`), and their toggles belong to
  the separate dock group in the top bar.
- **Space:** no explanatory or privacy text inside tool panels; the privacy link stays in the status bar.
- **AI calls:** only through the app's API (`/api/ai/*`), never from the browser to a provider; models and efforts
  come from the allow-list in `shared/ai.ts`; requests count against the per-account credits.
