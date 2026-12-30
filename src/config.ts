/**
 * Public configuration. The Trakt Client ID is a public identifier and is safe to commit
 * (login uses PKCE, so there is no secret and no server component).
 */
export const config = {
  /** Your Trakt application's Client ID (PKCE, no secret). */
  traktClientId: 'DxVnTswQIdegbiQF8VtVO5PAdGHa8xhZT3_a_m4-518',
  /** The Trakt One Pace show slug, taken from its trakt.tv/shows/<slug> URL. */
  traktShowSlug: 'one-pace',
  /**
   * Where worker/ runs, without a slash at the end ("https://one-pace-guide.<you>.workers.dev").
   * Empty: Preferences does not offer an addon link with your preferences.
   */
  addonUrl: 'https://one-pace-guide.nos4a2.workers.dev',
};

export const traktConfigured = (): boolean => config.traktClientId.length > 0;
