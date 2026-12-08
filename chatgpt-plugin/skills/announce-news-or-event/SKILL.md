---
name: announce-news-or-event
description: "Announce business news on the user's channels: an event, an opening, new opening hours, a closure or a milestone, with reminder posts before an event when wanted. Use when the user wants to tell their audience about news or an upcoming event."
---

# Announce news or an event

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

1. Call list_channels.
2. Collect what is announced, the date and time, the place when it applies, the details and the channels.
3. Call get_posting_rules for each platform.
4. Write the announcement.
5. For platforms that need media, ask for an image or video, offer files from list_media or a link through upload_media_from_url, and offer generate_image only when the user asks for an image to be generated.
6. Offer reminder posts before an event, for example a week before and the day before, and date none after the event.
7. Save drafts with schedule_post and list them.
