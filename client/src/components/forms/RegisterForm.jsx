import { Alert, Box, Link as MuiLink, TextField, Typography } from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import useAuth from '../../hooks/useAuth';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_APP_PATH, safeAppPath } from '../../routes/returnTo';
import { extractErrorMessage } from '../../services/serverCalls';
import useConnectivity from '../../hooks/useConnectivity';
import { InlineSpinner } from '../common/Spinner.jsx';
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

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
    // Server errors (wrong password, too many attempts) go in the alert; problems
    // with one field are shown on that field.
    const [registerError, setRegisterError] = useState('');
    const [fieldErrors, setFieldErrors] = useState({});
    const [registerMessage, setRegisterMessage] = useState('');

    const [isSubmitting, setIsSubmitting] = useState(false);

    const {onLogin} = useAuth();
    const offline = useConnectivity().status === "offline";
    const navigate = useNavigate();
    const location = useLocation();

    const doneTimer = useRef(null);
    const inputRefs = { email: useRef(null), password: useRef(null), confirmPassword: useRef(null) };
    const registerType = isSignup ? "signup" : "login";
    const otherPath = isSignup ? "/signin" : "/signup";

    useEffect(() => () => clearTimeout(doneTimer.current), []);

    // Errors stay until the user edits that field or submits again; they never
    // time out, so there is always time to read them.
    const validate = () => {
        const errors = {};
        if (!email) errors.email = "Enter your email address";
        else if (!EMAIL_REGEX.test(email)) errors.email = "Please enter a valid email address";

        if (!password) errors.password = "Enter your password";
        else if (isSignup && password.length < MIN_PASSWORD_LENGTH) {
            errors.password = `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
        } else if (isSignup && password.length > MAX_PASSWORD_LENGTH) {
            errors.password = `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
        }

        if (isSignup) {
            if (!confirmPassword) errors.confirmPassword = "Confirm your password";
            else if (password && password !== confirmPassword) errors.confirmPassword = "Passwords do not match";
        }
        return errors;
    };

    const changeField = (name, setter) => (e) => {
        setter(e.target.value);
        setRegisterError("");
        if (fieldErrors[name]) setFieldErrors(({ [name]: _cleared, ...rest }) => rest);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setRegisterError("");
        const errors = validate();
        setFieldErrors(errors);
        const firstInvalid = ["email", "password", "confirmPassword"].find((name) => errors[name]);
        if (firstInvalid) {
            inputRefs[firstInvalid].current?.focus();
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
            setRegisterError(extractErrorMessage(err));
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
            {offline && (
                <Alert severity="info" variant="outlined" role="note" icon={<CloudOffOutlinedIcon fontSize="inherit" />}>
                    {isSignup ? "Needs signal to sign up." : "Needs signal to sign in."}
                </Alert>
            )}
            <TextField
                label="Email" type="email" fullWidth required
                value={email} autoComplete="email" onChange={changeField("email", setEmail)}
                inputRef={inputRefs.email}
                error={Boolean(fieldErrors.email)} helperText={fieldErrors.email}
            />
            <TextField
                label="Password" type="password" fullWidth required
                value={password}
                autoComplete={isSignup ? "new-password" : "current-password"}
                inputRef={inputRefs.password}
                error={Boolean(fieldErrors.password)}
                helperText={fieldErrors.password ?? (isSignup ? `${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters` : undefined)}
                onChange={changeField("password", setPassword)}
            />
            {isSignup && (
                <TextField
                    label="Confirm password" type="password" fullWidth required
                    autoComplete="new-password"
                    inputRef={inputRefs.confirmPassword}
                    error={Boolean(fieldErrors.confirmPassword)} helperText={fieldErrors.confirmPassword}
                    value={confirmPassword} onChange={changeField("confirmPassword", setConfirmPassword)}
                />
            )}
            <NeedsSignalButton type="submit" variant="contained" size="large" fullWidth disabled={isSubmitting} sx={{ minHeight: 44 }}>
                {isSubmitting ? <InlineSpinner size={24} /> : (isSignup ? "Create Account" : "Log In")}
            </NeedsSignalButton>
            {registerError && <Alert severity="error" role="alert">{registerError}</Alert>}
            {registerMessage && <Alert severity="success" role="status">{registerMessage}</Alert>}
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
