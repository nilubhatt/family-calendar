/* Live API: Cognito sign-in (straight to AWS, no extra libraries) and calls to the app's own server. */
(function () {
  'use strict';
  const LS = 'fc.auth';
  let cfg = null;
  let auth = load();
  let pending = null; // { email, session } while choosing a first password

  function load() { try { return JSON.parse(localStorage.getItem(LS)) || null; } catch (e) { return null; } }
  function save(a) { auth = a; try { a ? localStorage.setItem(LS, JSON.stringify(a)) : localStorage.removeItem(LS); } catch (e) { /* private mode */ } }
  function claims(jwt) {
    try { return JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return {}; }
  }

  async function config() {
    if (!cfg) cfg = await (await fetch('api/config')).json();
    return cfg;
  }
  async function cognito(action, body) {
    const c = await config();
    const res = await fetch('https://cognito-idp.' + c.region + '.amazonaws.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + action },
      body: JSON.stringify(Object.assign({ ClientId: c.clientId }, body)),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const type = String(data.__type || '').split('#').pop();
      const msg = {
        NotAuthorizedException: 'That email or password is not right.',
        UserNotFoundException: 'That email or password is not right.',
        InvalidPasswordException: 'Pick a longer password, with at least 8 characters and a number.',
        CodeMismatchException: 'That code is not right.',
        ExpiredCodeException: 'That code has expired. Ask for a new one.',
        LimitExceededException: 'Too many tries. Wait a few minutes and try again.',
        PasswordResetRequiredException: 'You need a new password. Tap "Forgot password".',
      }[type] || data.message || 'Sign-in failed. Try again.';
      throw new Error(msg);
    }
    return data;
  }
  function keep(result, email) {
    const a = { id: result.IdToken, refresh: result.RefreshToken || (auth && auth.refresh), email: email || (auth && auth.email) };
    a.exp = claims(a.id).exp * 1000;
    save(a);
  }

  async function idToken() {
    if (!auth) return null;
    if (auth.exp - Date.now() > 120000) return auth.id;
    try {
      const r = await cognito('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: auth.refresh } });
      keep(r.AuthenticationResult);
      return auth.id;
    } catch (e) { save(null); return null; }
  }

  async function call(method, path, body) {
    const token = await idToken();
    if (!token) throw Object.assign(new Error('Please sign in again'), { status: 401 });
    const res = await fetch('api/' + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) save(null);
      throw Object.assign(new Error(data.error || 'Something went wrong'), { status: res.status });
    }
    return data;
  }
  const g = (gid) => 'groups/' + encodeURIComponent(gid);

  // Sabrina has no email: she signs in with a plain name, kept in Cognito as name@home.invalid (a domain that can never get mail).
  const login = (s) => { s = String(s || '').trim(); return s.includes('@') ? s : s.toLowerCase() + '@home.invalid'; };

  window.FCapi = {
    preview: false,
    async session() { return { signedIn: !!(auth && (await idToken())), email: auth && auth.email }; },
    async signIn(email, password) {
      email = login(email);
      const r = await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email.trim(), PASSWORD: password } });
      if (r.ChallengeName === 'NEW_PASSWORD_REQUIRED') { pending = { email: email.trim(), session: r.Session }; return { challenge: 'NEW_PASSWORD' }; }
      keep(r.AuthenticationResult, email.trim());
      return { ok: true };
    },
    async completeNewPassword(password) {
      const r = await cognito('RespondToAuthChallenge', { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: pending.session,
        ChallengeResponses: { USERNAME: pending.email, NEW_PASSWORD: password } });
      keep(r.AuthenticationResult, pending.email);
      pending = null;
      return { ok: true };
    },
    async forgot(email) {
      if (!String(email || '').includes('@')) throw new Error('Ask Nil or Marian to reset your password.');
      await cognito('ForgotPassword', { Username: email.trim() });
    },
    async confirmForgot(email, code, password) { await cognito('ConfirmForgotPassword', { Username: email.trim(), ConfirmationCode: code.trim(), Password: password }); },
    async signOut() {
      try { if (auth && auth.refresh) await cognito('RevokeToken', { Token: auth.refresh }); } catch (e) { /* signed out locally anyway */ }
      save(null);
    },
    me: () => call('GET', 'me'),
    load: (gid) => call('GET', g(gid)),
    createEvent: (gid, input) => call('POST', g(gid) + '/events', input),
    updateEvent: (gid, id, input, scope, occurrence) => call('PUT', g(gid) + '/events/' + encodeURIComponent(id), { input, scope, occurrence }),
    deleteEvent: (gid, id, scope, occurrence) => call('DELETE', g(gid) + '/events/' + encodeURIComponent(id) +
      (scope ? '?scope=' + encodeURIComponent(scope) + '&occurrence=' + encodeURIComponent(occurrence || '') : '')),
    approve: (gid, ids) => call('POST', g(gid) + '/approve', { ids }),
    keep: (gid, id) => call('POST', g(gid) + '/keep', { id }),
    seen: (gid, ids) => call('POST', g(gid) + '/seen', { ids }),
    settings: (gid, input) => call('PUT', g(gid) + '/settings', input),
    assistant: (gid, input) => call('POST', g(gid) + '/assistant', input),
    photos: (gid) => call('GET', g(gid) + '/photos'),
    setPhoto: (gid, key, data) => data ? call('PUT', g(gid) + '/photos/' + encodeURIComponent(key), { data }) : call('DELETE', g(gid) + '/photos/' + encodeURIComponent(key)),
    savePush: (subscription) => call('POST', 'push', { subscription }),
    removePush: (endpoint) => call('DELETE', 'push', { endpoint }),
  };
})();
