import { authApi } from './authApi';

describe('auth token branding migration', () => {
  beforeEach(() => localStorage.clear());

  it('moves existing authentication tokens to the ORION key', () => {
    localStorage.setItem('momentum:auth:v1', JSON.stringify({
      accessToken: 'existing-access',
      refreshToken: 'existing-refresh',
    }));

    expect(authApi.hasTokens()).toBe(true);
    expect(localStorage.getItem('orion:auth:v1')).toBe(JSON.stringify({
      accessToken: 'existing-access',
      refreshToken: 'existing-refresh',
    }));
    expect(localStorage.getItem('momentum:auth:v1')).toBeNull();
  });
});
