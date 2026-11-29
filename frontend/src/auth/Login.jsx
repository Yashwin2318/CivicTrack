import { useState } from "react";
import {
    signIn,
    confirmSignIn,
    signUp,
    confirmSignUp,
    resendSignUpCode,
    resetPassword,
    confirmResetPassword,
} from "aws-amplify/auth";
import { ArrowRight, Camera, Timer } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { passwordProblem } from "../lib/validation";

const TITLES = {
    login: "Welcome back",
    register: "Create an account",
    verify: "Verify your email",
    newPassword: "Set your new password",
    forgot: "Reset your password",
    reset: "Choose a new password",
};

const SUBMIT_LABELS = {
    login: "Sign in",
    register: "Create account",
    verify: "Verify email",
    newPassword: "Set new password",
    forgot: "Send reset code",
    reset: "Reset password",
};

function Field({ id, label, ...props }) {
    return (
        <>
            <label htmlFor={id}>{label}</label>
            <input id={id} {...props} />
        </>
    );
}

/* Decorative city map behind the sign-in card. Illustrative only: these pins are not complaint data. */
const BACKDROP_PINS = [
    [62, 30, "#BF3219", true], [74, 62, "#141414", true], [48, 74, "#8A867E", true], [86, 24, "#D6D2C9", false],
    [56, 48, "#141414", true], [90, 80, "#BF3219", true], [40, 18, "#8A867E", true], [68, 88, "#D6D2C9", false],
];

function CityBackdrop() {
    return (
        <div className="login-map" aria-hidden="true">
            <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
                <defs><pattern id="ct-grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#D6D2C9" strokeWidth="1" /></pattern></defs>
                <rect width="1440" height="900" fill="#E4E1DA" /><rect width="1440" height="900" fill="url(#ct-grid)" />
                <ellipse cx="1000" cy="300" rx="90" ry="46" fill="#D6D2C9" /><ellipse cx="1160" cy="660" rx="120" ry="54" fill="#D6D2C9" /><ellipse cx="620" cy="780" rx="70" ry="34" fill="#D6D2C9" />
                <g fill="none" stroke="#FFFFFF" strokeWidth="11" strokeLinecap="round">
                    <ellipse cx="860" cy="450" rx="600" ry="330" /><ellipse cx="860" cy="450" rx="320" ry="180" />
                    <path d="M860 450 L1440 120" /><path d="M860 450 L1440 840" /><path d="M860 450 L300 900" /><path d="M860 450 L480 0" /><path d="M860 450 L880 900" /><path d="M80 420 Q860 350 1440 470" />
                </g>
                <g className="login-roads" fill="none" stroke="#141414" strokeWidth="2" strokeLinecap="round" opacity=".22">
                    <ellipse cx="860" cy="450" rx="600" ry="330" /><path d="M860 450 L1440 120" /><path d="M300 900 L860 450" /><path d="M80 420 Q860 350 1440 470" />
                </g>
            </svg>
            {BACKDROP_PINS.map(([x, y, color, pulse]) => (
                <span key={`${x}-${y}`} className="login-pin" style={{ left: `${x}%`, top: `${y}%`, "--pin": color }}>
                    {pulse && <span className="ct-ring" style={{ animationDuration: color === "#BF3219" ? "1.1s" : "2.2s" }} />}
                    <b />
                </span>
            ))}
        </div>
    );
}

export default function Login() {
    const { refreshSession, demoLogin, demoAuthEnabled } = useAuth();
    const [mode, setMode] = useState("login");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [name, setName] = useState("");
    const [code, setCode] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmNewPassword, setConfirmNewPassword] = useState("");
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [loading, setLoading] = useState(false);

    function changeMode(nextMode, nextMessage = "") {
        setError("");
        setMessage(nextMessage);
        setMode(nextMode);
        setNewPassword("");
        setConfirmNewPassword("");
        setCode("");
    }

    function checkNewPassword(value) {
        if (value !== confirmNewPassword) throw new Error("The new passwords do not match.");
        const problem = passwordProblem(value);
        if (problem) throw new Error(problem);
    }

    async function handleSubmit(event) {
        event.preventDefault();
        setError("");
        setMessage("");
        setLoading(true);
        try {
            if (mode === "login") {
                const result = await signIn({ username: email.trim(), password });
                if (result.isSignedIn) {
                    await refreshSession();
                } else if (result.nextStep?.signInStep === "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED") {
                    changeMode("newPassword", "Your temporary password is accepted. Please create a new permanent password.");
                } else if (result.nextStep?.signInStep === "CONFIRM_SIGN_UP") {
                    changeMode("verify", "Please verify your email address first. Enter the code we sent you.");
                } else {
                    setMessage(`Additional sign-in step required: ${result.nextStep?.signInStep || "Please continue authentication."}`);
                }
            } else if (mode === "newPassword") {
                checkNewPassword(newPassword);
                const result = await confirmSignIn({ challengeResponse: newPassword });
                if (result.isSignedIn) await refreshSession();
                else setMessage(`Additional sign-in step required: ${result.nextStep?.signInStep || "Please continue authentication."}`);
            } else if (mode === "register") {
                const problem = passwordProblem(password);
                if (problem) throw new Error(problem);
                const result = await signUp({
                    username: email.trim(),
                    password,
                    options: { userAttributes: { email: email.trim(), name: name.trim() } },
                });
                if (result.isSignUpComplete) changeMode("login", "Registration completed. You can now sign in.");
                else if (result.nextStep?.signUpStep === "CONFIRM_SIGN_UP") changeMode("verify", "A verification code has been sent to your email.");
                else setMessage("Registration requires an additional step.");
            } else if (mode === "verify") {
                await confirmSignUp({ username: email.trim(), confirmationCode: code.trim() });
                setPassword("");
                changeMode("login", "Email verified successfully! You can now sign in.");
            } else if (mode === "forgot") {
                await resetPassword({ username: email.trim() });
                // Same message whether or not the account exists (no user enumeration).
                changeMode("reset", "If an account exists for this email, a reset code has been sent.");
            } else if (mode === "reset") {
                checkNewPassword(newPassword);
                await confirmResetPassword({ username: email.trim(), confirmationCode: code.trim(), newPassword });
                setPassword("");
                changeMode("login", "Password updated. Sign in with your new password.");
            }
        } catch (err) {
            setError(err.message || "Something went wrong.");
        } finally {
            setLoading(false);
        }
    }

    async function handleResendCode() {
        setError("");
        setMessage("");
        setLoading(true);
        try {
            await resendSignUpCode({ username: email.trim() });
            setMessage("A new verification code has been sent.");
        } catch (err) {
            setError(err.message || "Unable to resend verification code.");
        } finally {
            setLoading(false);
        }
    }

    const needsEmail = ["login", "register", "forgot", "newPassword"].includes(mode);
    const needsCode = mode === "verify" || mode === "reset";
    const needsNewPassword = mode === "newPassword" || mode === "reset";

    return (
        <div className="login-page">
            <CityBackdrop />
            <section className="login-intro" aria-labelledby="ct-intro-title">
                <span className="login-live"><span className="login-live-dot" />Live · Bengaluru</span>
                <h1 id="ct-intro-title">Your city,<br />live.</h1>
                <p>Report a civic problem in under a minute, then watch it travel to the right department and back to fixed, on the clock.</p>
                <ol className="login-steps">
                    <li><Camera size={22} aria-hidden="true" /><strong>Snap &amp; pin</strong><span>Photo and GPS location.</span></li>
                    <li><ArrowRight size={22} aria-hidden="true" /><strong>Auto-routed</strong><span>Straight to the right department and a free officer.</span></li>
                    <li><Timer size={22} aria-hidden="true" /><strong>On the clock</strong><span>Every complaint has an SLA timer. Miss it and it escalates.</span></li>
                </ol>
            </section>
            <div className="login-card">
                <div className="login-brand"><span className="ct-logo-dot" aria-hidden="true" /><span>CivicTrack</span></div>
                <p>Citizen Services Platform</p>
                <h2>{TITLES[mode]}</h2>
                <form onSubmit={handleSubmit} noValidate={false}>
                    {mode === "register" && (
                        <Field id="ct-name" label="Full name" required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter your full name" />
                    )}
                    {needsEmail && (
                        <Field id="ct-email" label="Email address" type="email" required autoComplete="email" disabled={mode === "newPassword"}
                            value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter your email" />
                    )}
                    {(mode === "login" || mode === "register") && (
                        <>
                            <Field id="ct-password" label="Password" type="password" required minLength={8}
                                autoComplete={mode === "login" ? "current-password" : "new-password"}
                                value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" />
                            {mode === "register" && <p className="login-hint">At least 8 characters with upper- and lower-case letters, a number and a symbol.</p>}
                        </>
                    )}
                    {mode === "newPassword" && <p>Your administrator provided a temporary password. Create a permanent password to continue.</p>}
                    {needsCode && (
                        <>
                            <p>Enter the code sent to {email || "your email"}.</p>
                            <Field id="ct-code" label={mode === "reset" ? "Reset code" : "Verification code"} required inputMode="numeric" autoComplete="one-time-code"
                                value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" />
                        </>
                    )}
                    {needsNewPassword && (
                        <>
                            <Field id="ct-new-password" label="New password" type="password" required minLength={8} autoComplete="new-password"
                                value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Enter your new password" />
                            <Field id="ct-confirm-password" label="Confirm new password" type="password" required minLength={8} autoComplete="new-password"
                                value={confirmNewPassword} onChange={(e) => setConfirmNewPassword(e.target.value)} placeholder="Re-enter your new password" />
                        </>
                    )}
                    {error && <p role="alert">{error}</p>}
                    {message && <p role="status">{message}</p>}
                    <button type="submit" disabled={loading}>{loading ? "Please wait..." : SUBMIT_LABELS[mode]}</button>
                </form>
                {mode === "login" && <button type="button" onClick={() => changeMode("forgot")}>Forgot your password?</button>}
                {mode === "verify" && (
                    <button type="button" disabled={loading} onClick={handleResendCode}>Resend verification code</button>
                )}
                {mode === "reset" && (
                    <button type="button" disabled={loading} onClick={() => changeMode("forgot")}>Send a new code</button>
                )}
                {["verify", "newPassword", "forgot", "reset"].includes(mode) && (
                    <button type="button" onClick={() => changeMode("login")}>Back to sign in</button>
                )}
                {(mode === "login" || mode === "register") && (
                    <button type="button" onClick={() => changeMode(mode === "login" ? "register" : "login")}>
                        {mode === "login" ? "New citizen? Create an account" : "Already registered? Sign in"}
                    </button>
                )}
                {demoAuthEnabled && mode === "login" && (
                    <div className="demo-login-panel">
                        <div className="demo-login-divider"><span>LOCAL PREVIEW</span></div>
                        <p>Preview a portal without connecting to AWS.</p>
                        <div className="demo-login-buttons">
                            <button type="button" onClick={() => demoLogin("Citizen")}>Preview Citizen Portal</button>
                            <button type="button" onClick={() => demoLogin("Officer")}>Preview Officer Portal</button>
                            <button type="button" onClick={() => demoLogin("Admin")}>Preview Admin Portal</button>
                        </div>
                        <small>Demo accounts are local-only and are not real user accounts.</small>
                    </div>
                )}
            </div>
        </div>
    );
}
