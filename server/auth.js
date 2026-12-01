/* Checks the Cognito ID token sent by the web app. */
'use strict';
const { CognitoJwtVerifier } = require('aws-jwt-verify');

function cognitoVerifier(userPoolId, clientId) {
  const v = CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: 'id' });
  return async function verify(headers) {
    const h = headers.authorization || headers.Authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!token) return null;
    try {
      const c = await v.verify(token);
      return { sub: c.sub, email: (c.email || '').toLowerCase(), name: c.name || c.given_name || '' };
    } catch (e) { return null; }
  };
}
module.exports = { cognitoVerifier };
