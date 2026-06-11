// WaaP SDK init config (per docs.waap.human.tech/sdk-cli-reference)
export const waapConfig = {
  config: {
    // REQUIRED for the login modal to render anything — without this the
    // modal opens with zero auth methods and login() silently does nothing
    authenticationMethods: ['email', 'phone', 'social'],
    styles: { darkMode: true },
    showSecured: true,
  },
  project: {
    name: 'DeFi Autopilot',
    entryTitle: 'Log in to DeFi Autopilot',
  },
}
