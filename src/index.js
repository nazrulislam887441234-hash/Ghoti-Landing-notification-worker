export default {
  async scheduled(event, env, ctx) {
    const isMorning = event.cron === "0 5 * * *";
    const msg = await generateAI(env, isMorning);
    ctx.waitUntil(sendFCM(env, msg.title, msg.body));
  },
  async fetch(req, env) {
    const msg = await generateAI(env, true);
    await sendFCM(env, msg.title, msg.body);
    return new Response("পাঠানো হইছে: " + msg.title + " / " + msg.body);
  }
};

async function generateAI(env, isMorning) {
  const themes = [
    "নতুন পণ্যের ল্যান্ডিং পেজ বানানো","পেজের লিংক ফেসবুকে শেয়ার করা",
    "পণ্যের ছবি সুন্দর করা","পণ্যের বিবরণ আকর্ষণীয় লেখা",
    "আজকের অর্ডার চেক করা","পুরনো পেজ আপডেট করা",
    "দাম স্পষ্ট করে লেখা","কাস্টমারের বিশ্বাস বাড়ানো",
    "এক পণ্যের জন্য আলাদা পেজ","বিক্রি বাড়ানোর টিপস",
    "লিংক হোয়াটসঅ্যাপে পাঠানো","অফারের কথা স্পষ্ট লেখা",
    "নতুন বিক্রেতাদের উৎসাহ","আজই প্রথম পেজ বানানো",
    "হেডলাইন আকর্ষণীয় করা","অর্ডার ফর্ম সহজ করা",
    "ক্যাশ অন ডেলিভারির কথা লেখা","রিভিউ যোগ করা",
    "ভিডিও যোগ করা","স্টক শেষ হওয়ার আগের তাড়া"
  ];
  const styles = ["প্রশ্ন দিয়ে শুরু","ছোট টিপসের মতো","বন্ধুর মতো ডাক দিয়ে","চ্যালেঞ্জ দিয়ে","ভুল ধরিয়ে দিয়ে","উৎসাহ দিয়ে","কৌতূহল তৈরি করে"];

  const slot = Math.floor(Date.now() / 86400000) * 2 + (isMorning ? 0 : 1);
  const theme = themes[slot % themes.length];
  const style = styles[slot % styles.length];
  const time = isMorning ? "সকাল ১১টা" : "সন্ধ্যা ৭টা";

  const history = JSON.parse(await env.HISTORY.get("sent") || "[]");
  const banned = history.slice(-30).map(h => h.title).join(" | ");

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const out = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
        messages: [
          { role: "system", content: "তুমি বাংলাদেশি অনলাইন বিক্রেতাদের জন্য লেখো। তারা অ্যাপ দিয়ে নিজের পণ্যের ল্যান্ডিং পেজ বানায়, ক্রেতা নয়। শুধু JSON দিবে।" },
          { role: "user", content:
            `সময়: ${time}। থিম: ${theme}। লেখার ধরন: ${style}। ` +
            `আগে পাঠানো এই শিরোনামগুলোর মতো একদমই লিখবে না: ${banned || "নাই"}। ` +
            `সম্পূর্ণ নতুন শব্দে বাংলায় পুশ নোটিফিকেশন লেখো। ` +
            `title সর্বোচ্চ ৬ শব্দ, শেষে ১টা ইমোজি। body সর্বোচ্চ ১২ শব্দ। ` +
            `মিথ্যা বিক্রি বা আয়ের প্রতিশ্রুতি দিবে না। ` +
            `ফরম্যাট: {"title":"...","body":"..."}`
          }
        ],
        temperature: 0.9 + attempt * 0.1,
        max_tokens: 150
      });

      const msg = JSON.parse(out.response.match(/\{[\s\S]*\}/)[0]);
      const clean = s => s.replace(/[^\u0980-\u09FFa-z0-9]/gi, "");
      const isRepeat = history.some(h => clean(h.title) === clean(msg.title));

      if (msg.title && msg.body && !isRepeat && /[\u0980-\u09FF]/.test(msg.title)) {
        history.push(msg);
        await env.HISTORY.put("sent", JSON.stringify(history.slice(-60)));
        return msg;
      }
    } catch (e) { console.log(e); }
  }

  return isMorning
    ? { title: "আজ নতুন পেজ বানিয়েছেন? 🚀", body: "একটা পণ্যের ল্যান্ডিং পেজ বানিয়ে লিংক শেয়ার করুন" }
    : { title: "আজকের অর্ডার দেখেছেন? 📦", body: "অ্যাপে ঢুকে আজকের অর্ডারগুলো চেক করে নিন" };
}

async function sendFCM(env, title, body) {
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const token = await getAccessToken(sa);
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: {
        topic: "all_users",
        notification: { title, body },
        android: {
          priority: "high",
          restricted_package_name: "com.ghotimarket.landing"
        }
      }})
    }
  );
  console.log(await res.text());
}

async function getAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const enc = o => btoa(JSON.stringify(o)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
  const unsigned = enc({alg:"RS256",typ:"JWT"}) + "." + enc({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now, exp: now + 3600
  });
  const keyData = Uint8Array.from(
    atob(sa.private_key.replace(/-----[^-]+-----/g,"").replace(/\s/g,"")),
    c => c.charCodeAt(0)
  );
  const key = await crypto.subtle.importKey(
    "pkcs8", keyData,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = unsigned + "." + btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`
  });
  return (await r.json()).access_token;
}
