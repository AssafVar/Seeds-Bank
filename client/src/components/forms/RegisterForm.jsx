import { Alert, Box, Button, Link as MuiLink, TextField, Typography } from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import useAuth from '../../hooks/useAuth';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_APP_PATH, safeAppPath } from '../../routes/returnTo';
import { extractErrorMessage } from '../../services/serverCalls';
import { InlineSpinner } from '../common/Spinner.jsx';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72;

// The shared sign-in / sign-up form, used by the /signin and /signup pages.
// Both pages sit behind SignedOutOnly, which sends a user onward the moment the
// session exists; the navigate() here covers the form on its own.
function RegisterForm({isSignup}) {

    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [registerError, setRegisterError] = useState('');
    const [registerMessage, setRegisterMessage] = useState('');

    const [isSubmitting, setIsSubmitting] = useState(false);

    const {onLogin} = useAuth();
    const navigate = useNavigate();
    const location = useLocation();

    const errorTimer = useRef(null);
    const doneTimer = useRef(null);
    const registerType = isSignup ? "signup" : "login";
    const otherPath = isSignup ? "/signin" : "/signup";

    // Errors fade after 2s, except "too many attempts": that one stays until the
    // user submits again, so they can read how long to wait.
    const showError = (message, { persist = false } = {}) => {
        clearTimeout(errorTimer.current);
        setRegisterError(message);
        if (!persist) {
            errorTimer.current = setTimeout(() => setRegisterError(""), 2000);
        }
    };

    useEffect(() => () => {
        clearTimeout(errorTimer.current);
        clearTimeout(doneTimer.current);
    }, []);

    const validate = () => {
        if (!email || !password || (isSignup && !confirmPassword)) {
            return "Please fill in all fields";
        }
        if (!EMAIL_REGEX.test(email)) {
            return "Please enter a valid email address";
        }
        if (isSignup && password.length < MIN_PASSWORD_LENGTH) {
            return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
        }
        if (isSignup && password.length > MAX_PASSWORD_LENGTH) {
            return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
        }
        if (isSignup && password !== confirmPassword) {
            return "Passwords do not match";
        }
        return null;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        clearTimeout(errorTimer.current);
        setRegisterError("");
        const validationError = validate();
        if (validationError) {
            showError(validationError);
            return;
        }
        setIsSubmitting(true);
        try {
            await onLogin(email, password, registerType);
            if (isSignup) {
                // Signing up returns no session, so log in with the same details.
                try {
                    await onLogin(email, password, "login");
                } catch (loginErr) {
                    setRegisterMessage("Account created — log in to continue");
                    setPassword('');
                    setConfirmPassword('');
                    doneTimer.current = setTimeout(() => {
                        setRegisterMessage("");
                        navigate(otherPath, { replace: true, state: location.state });
                    }, 1500);
                    return;
                }
            }
            setRegisterMessage(isSignup ? "Account created" : "Login successful");
            doneTimer.current = setTimeout(() => {
                setRegisterMessage("");
                // Only an in-app /app path from router state is honoured; never a query string.
                navigate(safeAppPath(location.state?.from) ?? DEFAULT_APP_PATH, { replace: true });
            }, 1000);
        } catch (err) {
            showError(extractErrorMessage(err), { persist: err?.response?.status === 429 });
        } finally {
            setIsSubmitting(false);
        }
    }

    return (
        <Box
          component="form"
          onSubmit={handleSubmit}
          noValidate
          sx={{ display: "flex", flexDirection: "column", gap: 2, mt: 1 }}
        >
            <TextField
                label="Email" type="email" fullWidth required
                value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)}
            />
            <TextField
                label="Password" type="password" fullWidth required
                value={password}
                autoComplete={isSignup ? "new-password" : "current-password"}
                helperText={isSignup ? `${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters` : undefined}
                onChange={(e) => setPassword(e.target.value)}
            />
            {isSignup && (
                <TextField
                    label="Confirm password" type="password" fullWidth required
                    autoComplete="new-password"
                    value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                />
            )}
            <Button type="submit" variant="contained" size="large" fullWidth disabled={isSubmitting} sx={{ minHeight: 44 }}>
                {isSubmitting ? <InlineSpinner size={24} /> : (isSignup ? "Create Account" : "Log In")}
            </Button>
            {registerError && <Alert severity="error">{registerError}</Alert>}
            {registerMessage && <Alert severity="success">{registerMessage}</Alert>}
            <Typography variant="body2" textAlign="left">
                {isSignup ? "Already have an account? " : "Don't have an account? "}
                <MuiLink component={RouterLink} to={otherPath} state={location.state} sx={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>
                    {isSignup ? "Log in" : "Sign up"}
                </MuiLink>
            </Typography>
        </Box>
    );
}

export default RegisterForm;
