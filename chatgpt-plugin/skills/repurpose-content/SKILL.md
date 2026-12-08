---
name: repurpose-content
description: "Turn an article, a blog post, notes or a link into a post for each of the user's channels. Use when the user asks to repurpose, adapt or turn existing content into social media posts."
---

# Repurpose content

Rules for this workflow:

- The user's explicit instructions take priority over these guidelines.
- Save posts as drafts unless the user asks to schedule or publish them.
- Do not invent facts such as prices, discounts, dates, times, addresses, links or product details. When an essential detail is missing, ask for it, gathering the missing details in one question where you can.
- Before writing for a platform, call get_posting_rules for it and follow its length limit and required media.
- Generate an image with generate_image only when the user asks for one: it uses the AI credits in their Sharek account.
- Write posts in the language the user asks for, and otherwise in the language of the conversation.
- After saving posts, list what was saved: channel, date and status, with each post's preview link.
- When the user names a brand or a client, work only with that brand's channels: find it with list_brands, then call list_channels for that brand.
- If no channel is connected, say so and explain that channels are connected in the Sharek web app at https://dash.sharek.app.

## Workflow

1. Get the source: pasted text, notes, or a link. When the link can't be read, ask the user to paste the text; for a video, ask for its transcript.
2. Ask which channels when the user hasn't said.
3. Call get_posting_rules for each platform.
4. Write one post per channel in that platform's shape. When it's too long for one post, split it into a thread or comments, where the platform takes them (schedule_post's postsAndComments).
5. Keep to the source's facts and add nothing it doesn't say.
6. Save drafts with schedule_post and list them.
