import { useState } from 'react';
import AuthContext from '../contexts/AuthContext.js';
import { confirmUser } from '../services/serverCalls';

const STORAGE_KEY = 'activeUser';

// Reads the exp claim (seconds since epoch) from a JWT payload without any
// library. The signature is NOT verified here - the server does that on every
// request; this only avoids showing a signed-in UI for a token that has
// already expired. A token we cannot decode (or without exp) is left to the
// server to judge.
function isTokenExpired(token) {
    try {
        const payload = token.split('.')[1];
        if (!payload) return false;
        const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
        const claims = JSON.parse(atob(padded));
        return typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now();
    } catch (e) {
        return false;
    }
}

// Returns the stored session or null. Corrupt JSON, a missing token or userId,
// or an expired token all count as signed out and clear the stored value.
function readStoredUser() {
    let raw;
    try {
        raw = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
        return null;
    }
    if (!raw) return null;
    try {
        const user = JSON.parse(raw);
        const valid =
            user && typeof user === 'object' &&
            typeof user.token === 'string' && user.token &&
            typeof user.userId === 'string' && user.userId;
        if (valid && !isTokenExpired(user.token)) {
            // isAdmin only gates the UI (the server's AdminOnly policy decides), but a
            // tampered non-boolean value must not show admin screens.
            return {...user, isAdmin: user.isAdmin === true};
        }
    } catch (e) {
        // fall through to clearing
    }
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
        // nothing more to do
    }
    return null;
}

function AuthProvider({children}) {
    const [activeUser, setActiveUser] = useState(readStoredUser);

    async function handleLogin(email, password, register) {
        const response = await confirmUser(email, password, register);
        if (register === "login") {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(response.data));
          setActiveUser(response.data);
        }
        return response;
    }
    async function handleLogout(e) {
        localStorage.removeItem(STORAGE_KEY);
        setActiveUser(null);
      }
    function updateActiveUser(patch) {
        const updatedUser = { ...activeUser, ...patch };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedUser));
        setActiveUser(updatedUser);
    }

    // activeUser.isAdmin comes from browser storage, so it only decides what the
    // UI shows. The server's AdminOnly policy is the authority on admin access.
    // isReady is true from the first render because the session is read
    // synchronously; it exists so guards need not change if that ever becomes async.
    const value = { activeUser, isReady: true, onLogin: handleLogin, onLogout: handleLogout, updateActiveUser };

      return (
        <AuthContext.Provider value={value}>
          {children}
        </AuthContext.Provider>
      );
}
export default AuthProvider;
