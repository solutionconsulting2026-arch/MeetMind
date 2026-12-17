// Team accounts: users, password hashing, signed session cookies, per-user
// Claude connector tokens. The built-in "admin" account signs in with
// APP_PASSWORD and is never stored, so an admin can't be locked out.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { config } from "./config.js";
import { storage } from "./storage.js";

const scrypt = promisify(crypto.scrypt);
const USERS_KEY = "users/users.json";
const COOKIE = "mm_session";
const SESSION_DAYS = 30;

export const authEnabled = Boolean(config.appPassword);
export const ADMIN = { id: "admin", username: "admin", name: "Administrator", role: "admin", builtIn: true };

const secret =
  process.env.SESSION_SECRET ||
  crypto.createHash("sha256").update(`meetmind-session:${config.appPassword}:${config.mcpToken}`).digest();

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---- Users store -----------------------------------------------------------
export async function loadUsers() {
  return (await storage.getJSON(USERS_KEY))?.users || [];
}
async function saveUsers(users) {
  await storage.putJSON(USERS_KEY, { users });
}
export function publicUser(u) {
  if (!u) return null;
  const { passwordHash, mcpTokenHash, ...rest } = u;
  return { ...rest, hasConnector: Boolean(mcpTokenHash) };
}

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
async function verifyPassword(pw, stored) {
  const [, salt, hash] = String(stored).split("$");
  if (!salt || !hash) return false;
  const got = await scrypt(pw, Buffer.from(salt, "base64"), 64);
  return crypto.timingSafeEqual(got, Buffer.from(hash, "base64"));
}
export const tempPassword = () => crypto.randomBytes(9).toString("base64url");
const newConnectorToken = () => `mm_${crypto.randomBytes(24).toString("hex")}`;

const err = (status, message) => Object.assign(new Error(message), { status });
const USERNAME = /^[a-z0-9][a-z0-9._@-]{1,63}$/;

export async function createUser({ username, name, role = "member", password }) {
  username = String(username || "").trim().toLowerCase();
  if (!USERNAME.test(username)) throw err(400, "Username: 2-64 characters, letters, digits, . _ - @");
  if (username === ADMIN.username) throw err(400, `"${ADMIN.username}" is reserved`);
  if (!["admin", "member"].includes(role)) throw err(400, "role must be admin or member");
  const users = await loadUsers();
  if (users.some((u) => u.username === username)) throw err(409, "That username already exists");
  const pw = password || tempPassword();
  if (pw.length < 8) throw err(400, "Password must be at least 8 characters");
  const user = {
    id: `u_${crypto.randomBytes(6).toString("hex")}`,
    username,
    name: String(name || username).trim().slice(0, 80),
    role,
    disabled: false,
    mustChangePassword: !password,
    passwordHash: await hashPassword(pw),
    sessionVersion: 1,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  await saveUsers(users);
  return { user: publicUser(user), password: pw };
}

export async function updateUser(id, patch, actor) {
  const users = await loadUsers();
  const u = users.find((x) => x.id === id);
  if (!u) throw err(404, "User not found");
  if (patch.name != null) u.name = String(patch.name).trim().slice(0, 80) || u.name;
  if (patch.role != null) {
    if (!["admin", "member"].includes(patch.role)) throw err(400, "role must be admin or member");
    u.role = patch.role;
  }
  if (patch.disabled != null) {
    if (actor?.id === id && patch.disabled) throw err(400, "You can't disable your own account");
    u.disabled = Boolean(patch.disabled);
    u.sessionVersion++; // signs the user out everywhere
  }
  let password;
  if (patch.resetPassword) {
    password = tempPassword();
    u.passwordHash = await hashPassword(password);
    u.mustChangePassword = true;
    u.sessionVersion++;
  }
  await saveUsers(users);
  return { user: publicUser(u), password };
}

export async function deleteUser(id, actor) {
  if (actor?.id === id) throw err(400, "You can't delete your own account");
  const users = await loadUsers();
  const next = users.filter((u) => u.id !== id);
  if (next.length === users.length) throw err(404, "User not found");
  await saveUsers(next);
}

export async function changeOwnPassword(user, current, next) {
  if (user.builtIn) throw err(400, "The admin password is the APP_PASSWORD setting in Vercel");
  if (String(next || "").length < 8) throw err(400, "New password must be at least 8 characters");
  const users = await loadUsers();
  const u = users.find((x) => x.id === user.id);
  if (!u || !(await verifyPassword(current, u.passwordHash))) throw err(400, "Current password is wrong");
  u.passwordHash = await hashPassword(next);
  u.mustChangePassword = false;
  u.sessionVersion++;
  await saveUsers(users);
  return u;
}

export async function rotateConnector(user) {
  if (user.builtIn) throw err(400, "The admin connector uses the MCP_TOKEN setting");
  const users = await loadUsers();
  const u = users.find((x) => x.id === user.id);
  const token = newConnectorToken();
  u.mcpTokenHash = sha256(token);
  await saveUsers(users);
  return token;
}

// ---- Login & sessions ------------------------------------------------------
export async function login(username, password) {
  username = String(username || "").trim().toLowerCase();
  if (username === ADMIN.username && authEnabled && safeEqual(password, config.appPassword)) return ADMIN;
  const u = (await loadUsers()).find((x) => x.username === username);
  const ok = u && !u.disabled && (await verifyPassword(String(password || ""), u.passwordHash));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 400)); // slow down guessing
    return null;
  }
  return u;
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}
function unsign(token) {
  const [body, mac] = String(token || "").split(".");
  if (!body || !mac) return null;
  const want = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  if (!safeEqual(mac, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

export function setSession(res, user) {
  const token = sign({ uid: user.id, v: user.sessionVersion || 0, exp: Date.now() + SESSION_DAYS * 864e5 });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: config.publicUrl.startsWith("https"),
    sameSite: "lax",
    maxAge: SESSION_DAYS * 864e5,
    path: "/",
  });
}
export function clearSession(res) {
  res.clearCookie(COOKIE, { path: "/" });
}

function readCookie(req) {
  const m = (req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export async function userFromRequest(req) {
  if (!authEnabled) return ADMIN; // local dev without APP_PASSWORD
  const p = unsign(readCookie(req));
  if (!p) return null;
  if (p.uid === ADMIN.id) return ADMIN;
  const u = (await loadUsers()).find((x) => x.id === p.uid);
  if (!u || u.disabled || (u.sessionVersion || 0) !== p.v) return null;
  return u;
}

// Claude connector: the global MCP_TOKEN acts as the admin; each user can have their own token.
export async function userFromConnectorToken(token) {
  if (!token) return null;
  if (config.mcpToken && safeEqual(token, config.mcpToken)) return ADMIN;
  if (!config.mcpToken && !authEnabled) return ADMIN;
  const h = sha256(token);
  const u = (await loadUsers()).find((x) => x.mcpTokenHash && safeEqual(x.mcpTokenHash, h));
  return u && !u.disabled ? u : null;
}

// ---- Express middleware ----------------------------------------------------
export const requireUser = async (req, res, next) => {
  try {
    const user = await userFromRequest(req);
    if (!user) return res.status(401).json({ error: "Please sign in" });
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
};
export const requireAdmin = (req, res, next) =>
  req.user?.role === "admin" ? next() : res.status(403).json({ error: "Admins only" });

// ---- Meeting access --------------------------------------------------------
export const isAdmin = (u) => u?.role === "admin";
export const canView = (u, m) => isAdmin(u) || m.ownerId === u.id || m.shared === true;
export const canEdit = (u, m) => isAdmin(u) || m.ownerId === u.id;
