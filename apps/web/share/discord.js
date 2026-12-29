/** Who somebody is, according to Discord. For another service, write these two functions for it. */
const API = "https://discord.com/api/v10";

/** Where a visitor goes to sign in. They come back to `back` with ?code= and ?state=. */
export const signInAt = ({ DISCORD_CLIENT_ID }, back, state) =>
  `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: DISCORD_CLIENT_ID, response_type: "code", scope: "identify", redirect_uri: back, state })}`;

/** @returns {Promise<{id: string, name: string, image: string | null}>} */
export async function whoIs({ DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET }, back, code) {
  const ask = async (path, options) => {
    const response = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(8000), ...options });
    if (!response.ok) throw new Error(`Discord ${path}: ${response.status}`);
    return response.json();
  };
  const { access_token: token } = await ask("oauth2/token", { method: "POST",
    body: new URLSearchParams({ client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: back }) });
  const { id, username, global_name: name, avatar } = await ask("users/@me", { headers: { Authorization: `Bearer ${token}` } });
  return { id, name: name || username, image: avatar ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.webp?size=64` : null };
}
