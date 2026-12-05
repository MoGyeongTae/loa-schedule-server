import { Router } from "express";
import { MemoryStore, rateLimit } from "express-rate-limit";
import { signAuthToken } from "../util/auth/jwt";
import { verifyPassword } from "../util/auth/password";
import { supabase } from "../supabase";

export const authRouter = Router();

// 비밀번호 최대 길이. bcrypt는 앞 72바이트만 보므로 너무 긴 값은 의미가 없고,
// 아주 긴 값으로 서버 CPU를 낭비시키는 것도 막는다.
export const PASSWORD_MAX_LENGTH = 128;

// 없는 사용자로 로그인할 때도 진짜 사용자와 같은 시간이 걸리도록 비교에 쓰는 더미 해시.
// 아무 비밀번호와도 맞지 않는 임의 값의 해시이며, 실제 해시와 같은 강도(rounds 12)로 만들었다.
// (응답 시간 차이로 아이디가 있는지 없는지 알아내는 것을 막는다.)
const DUMMY_PASSWORD_HASH =
  "$2b$12$OtXKlba3PnraZcr3vltFW.upWPjul4z2FcHMeUOgTSodoi7g.3U4u";

// 로그인 시도 제한: 같은 IP에서 15분에 10번까지. 넘으면 429.
// 저장소를 export 해 두어 테스트가 테스트마다 기록을 비울 수 있게 한다.
export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX = 10;
export const loginRateLimitStore = new MemoryStore();

const loginRateLimiter = rateLimit({
  windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
  limit: LOGIN_RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  store: loginRateLimitStore,
  message: {
    error: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  },
});

authRouter.post("/login", loginRateLimiter, async (req, res) => {
  const { user_id, password } = req.body ?? {};

  if (typeof user_id !== "string" || user_id.trim() === "") {
    res.status(400).json({ error: "user_id is required" });
    return;
  }

  if (typeof password !== "string" || password === "") {
    res.status(400).json({ error: "password is required" });
    return;
  }

  if (password.length > PASSWORD_MAX_LENGTH) {
    res.status(400).json({ error: "password is too long" });
    return;
  }

  const { data: user, error } = await supabase
    .from("users")
    .select("id, user_id, user_role, display_name, password_hash")
    .eq("user_id", user_id.trim())
    .maybeSingle();

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  // 사용자가 없거나 해시가 없어도 더미 해시와 비교해서 걸리는 시간을 맞춘다.
  const hasHash = typeof user?.password_hash === "string";
  const compared = await verifyPassword(
    password,
    hasHash ? user.password_hash : DUMMY_PASSWORD_HASH,
  );
  const passwordOk = hasHash && compared;

  if (!user || !passwordOk) {
    res.status(401).json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." });
    return;
  }

  if (
    typeof user.display_name !== "string" ||
    user.display_name.trim() === ""
  ) {
    res.status(500).json({ error: "사용자 이름을 확인할 수 없습니다." });
    return;
  }

  const token = signAuthToken({
    id: user.id,
    user_id: user.user_id,
    user_role: user.user_role,
    display_name: user.display_name.trim(),
  });

  res.status(200).json({ message: "로그인 성공", token });
});
