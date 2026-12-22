import { useEffect, useState } from 'react';
import AuthContext from '../contexts/AuthContext.js';
import { confirmUser } from '../services/serverCalls';

const STORAGE_KEY = 'activeUser';

// A phone opened in the field after the 2 hour login has run out keeps the
// person's id (never the token) for this long after the last sign-in, so the
// offline queue of that user can still be opened. After that: signed out.
export const EXPIRED_SESSION_MAX_MS = 3 * 24 * 60 * 60 * 1000;

// Same shape the server gives (22 url-safe characters); the id names the
// per-user offline database, so it is checked before it is trusted.
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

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

function isWithinExpiredWindow(signedInAt) {
    if (typeof signedInAt !== 'number' || !Number.isFinite(signedInAt)) return false;
    const age = Date.now() - signedInAt;
    // A sign-in time in the future would stretch the window: not trusted.
    return age >= 0 && age <= EXPIRED_SESSION_MAX_MS;
}

// The kept form of a session whose token has run out: id and display fields
// stay, the token goes, admin is never granted, nothing extends the old token.
function toExpiredSession(user) {
    const kept = {...user, isAdmin: false, expired: true};
    delete kept.token;
    return kept;
}

// Returns the stored session or null. Corrupt JSON, a missing userId, or a
// session that is neither valid nor inside the 3 day offline window count as
// signed out and clear the stored value. A valid-looking token that has expired
// becomes an "expired" session (no token, not admin) while inside the window.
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
        const isObject = user && typeof user === 'object';
        const hasUserId = isObject && typeof user.userId === 'string' && user.userId;
        const hasToken = isObject && typeof user.token === 'string' && user.token;
        if (hasUserId && hasToken && !isTokenExpired(user.token)) {
            // isAdmin only gates the UI (the server's AdminOnly policy decides), but a
            // tampered non-boolean value must not show admin screens.
            return {...user, isAdmin: user.isAdmin === true};
        }
        const canKeepExpired =
            hasUserId && USER_ID_PATTERN.test(user.userId) && isWithinExpiredWindow(user.signedInAt) &&
            (hasToken ? isTokenExpired(user.token) : user.expired === true);
        if (canKeepExpired) {
            const expired = toExpiredSession(user);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(expired)); // drops the old token from storage
            return expired;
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

    // Another tab signed out, or signed in as someone else: follow it. The
    // storage event only fires in the OTHER tabs, so this never loops.
    useEffect(() => {
        function onStorage(event) {
            if (event.key !== STORAGE_KEY && event.key !== null) return;
            setActiveUser(readStoredUser());
        }
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, []);

    // An expired login is only good for the 3 day offline window. A page that stays open past it ends
    // the session too (checked every minute and when the tab comes back). The phone's offline data is
    // not touched: it waits for the next sign-in of the same account.
    useEffect(() => {
        if (!activeUser?.expired) return undefined;
        const check = () => {
            if (isWithinExpiredWindow(activeUser.signedInAt)) return;
            // Reads the stored value the way a page load does: outside the window it clears it and gives
            // null; a newer sign-in made in another tab is followed instead.
            setActiveUser(readStoredUser());
        };
        const timer = setInterval(check, 60000);
        document.addEventListener('visibilitychange', check);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', check);
        };
    }, [activeUser]);

    async function handleLogin(email, password, register) {
        const response = await confirmUser(email, password, register);
        if (register === "login") {
          // signedInAt starts the 3 day offline window; the server never sends it.
          const session = {...response.data, signedInAt: Date.now()};
          localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
          setActiveUser(session);
        }
        return response;
    }
    async function handleLogout(e) {
        localStorage.removeItem(STORAGE_KEY);
        setActiveUser(null);
      }
    function updateActiveUser(patch) {
        // A fresh token from the server (password change) is a fresh sign-in.
        const refreshed = typeof patch?.token === 'string' && patch.token ? { signedInAt: Date.now() } : {};
        const updatedUser = { ...activeUser, ...patch, ...refreshed };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedUser));
        setActiveUser(updatedUser);
    }

    // The server turned the token down (401, or 403 for the wrong account): keep the
    // person's id for the offline window, drop the token, and let them sign in again.
    // Nothing offline is touched here.
    function expireSession() {
        if (!activeUser || activeUser.expired) return;
        // This tab's copy may be stale (another tab signed out or in as someone else):
        // only expire the session that is really stored for this same user and token.
        let stored = null;
        try {
            stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
        } catch (e) {
            stored = null;
        }
        if (!stored || stored.userId !== activeUser.userId || stored.token !== activeUser.token) {
            setActiveUser(readStoredUser());
            return;
        }
        if (!isWithinExpiredWindow(stored.signedInAt)) {
            handleLogout();
            return;
        }
        const expired = toExpiredSession(stored);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(expired));
        } catch (e) {
            // the in-memory state still changes below
        }
        setActiveUser(expired);
    }

    // activeUser.isAdmin comes from browser storage, so it only decides what the
    // UI shows. The server's AdminOnly policy is the authority on admin access.
    // isReady is true from the first render because the session is read
    // synchronously; it exists so guards need not change if that ever becomes async.
    const value = { activeUser, isReady: true, onLogin: handleLogin, onLogout: handleLogout, updateActiveUser, expireSession };

      return (
        <AuthContext.Provider value={value}>
          {children}
        </AuthContext.Provider>
      );
}
export default AuthProvider;
