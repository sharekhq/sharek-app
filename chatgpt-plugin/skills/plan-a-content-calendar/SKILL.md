---
name: plan-a-content-calendar
description: "Plan a week or a month of social media posts for the user's connected channels and save them as drafts. Use when the user asks to plan posts, build a content calendar or a posting schedule, or fill the coming days or weeks with posts."
---

# Plan a content calendar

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
2. Collect the business or topic, the goals, the period, how often to post, the channels (all connected channels if the user doesn't say) and the posting times (when none are given, pick them and say which).
3. Call get_posting_rules for each platform.
4. Show the plan as a list of date, time, channel and topic, and ask the user to confirm or change it.
5. For platforms that need media, ask for an image or video, offer files from list_media or a link through upload_media_from_url, and offer generate_image only when the user asks for an image to be generated.
6. After confirmation, create each post with schedule_post as a draft (scheduled only if the user asked).
7. List what was saved.
