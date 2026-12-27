const test = require("node:test");
const assert = require("node:assert/strict");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const { checkSocialIntegrations, selectNewVideos } = require("../../src/utils/socialIntegrationUtils");

const HOUR = 60 * 60 * 1000;
const at = (hoursAgo) => new Date(Date.now() - hoursAgo * HOUR);
const entry = (id, date) => `<entry><yt:videoId>${id}</yt:videoId><title>${id}</title><published>${date.toISOString()}</published></entry>`;

function setup(t, { youtube = [], twitch = [], send, feed = "", stream = null }) {
  const saved = [];
  const sent = [];
  t.mock.method(GuildConfiguration, "find", () => ({ lean: async () => [{ guildId: "g", integrations: { youtube, twitch } }] }));
  t.mock.method(GuildConfiguration, "updateOne", async (_q, { $set }) => saved.push($set));
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    text: async () => `<title>Chaine</title>${feed}`,
    json: async () => ({ data: { user: { displayName: "S", stream } } }),
  }));
  const channel = { name: "c", isTextBased: () => true, send: send ?? (async (m) => sent.push(m)) };
  const client = { guilds: { cache: new Map([["g", { id: "g", name: "G", channels: { cache: new Map([["c", channel]]) } }]]) } };
  return { saved, sent, run: () => checkSocialIntegrations(client) };
}
const yt = (state) => ({ id: "y", enabled: true, channelId: "UC", discordChannelId: "c", ...state });
const tw = (state) => ({ id: "t", enabled: true, streamerLogin: "s", discordChannelId: "c", ...state });

test("toutes les nouvelles vidéos sont annoncées, dans l'ordre", async (t) => {
  const feed = entry("c", at(1)) + entry("b", at(2)) + entry("a", at(5));
  const { run, sent, saved } = setup(t, { feed, youtube: [yt({ lastVideoId: "a" })] });
  await run();
  assert.deepEqual(sent.map((m) => m.embeds[0].data.title), ["b", "c"]);
  assert.equal(saved.at(-1)["integrations.youtube.$.lastVideoId"], "c");
});

test("dernière vidéo supprimée ou première vérification : pas d'alerte rétroactive", async (t) => {
  assert.deepEqual(selectNewVideos([{ videoId: "a", published: at(5) }], { lastVideoId: "supprimée", lastPublishedAt: at(1) }), []);
  const { run, sent, saved } = setup(t, { feed: entry("a", at(1)), youtube: [yt({ lastVideoId: null })] });
  await run();
  assert.equal(sent.length, 0);
  assert.equal(saved.length, 1);
});

test("envoi raté : réessayé, sauf si l'erreur est définitive", async (t) => {
  const options = { feed: entry("b", at(1)) + entry("a", at(5)), youtube: [yt({ lastVideoId: "a" })] };
  const temporary = setup(t, { ...options, send: async () => { throw new Error("réseau"); } });
  await temporary.run();
  assert.equal(temporary.saved.length, 0);
  const permanent = setup(t, { ...options, send: async () => { throw Object.assign(new Error("refusé"), { code: 50013 }); } });
  await permanent.run();
  assert.equal(permanent.saved.length, 1);
});

test("Twitch : une alerte par stream, même après une coupure", async (t) => {
  const stream = { id: "1", title: "Live", game: { name: "MC" }, viewersCount: 3 };
  const fresh = setup(t, { stream, twitch: [tw({ isLive: false, lastStreamId: "0" })] });
  await fresh.run();
  assert.equal(fresh.sent.length, 1);
  const resumed = setup(t, { stream, twitch: [tw({ isLive: false, lastStreamId: "1" })] });
  await resumed.run();
  assert.equal(resumed.sent.length, 0);
  assert.equal(resumed.saved.length, 1);
});

test("deux passages simultanés n'envoient qu'une alerte", async (t) => {
  const { run, sent } = setup(t, { feed: entry("b", at(1)) + entry("a", at(5)), youtube: [yt({ lastVideoId: "a" })] });
  await Promise.all([run(), run()]);
  assert.equal(sent.length, 1);
});
