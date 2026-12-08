---
name: get-started
description: 'Set up Sharek right after it is installed: check which social media channels are connected and suggest a first step. Use when the user has just installed Sharek or asks how to get started with it.'
---

# Get started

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
2. If no channel is connected, say that no channel is connected yet, that channels are connected in the Sharek web app at https://dash.sharek.app, and what Sharek can do once one is connected: plan, write and schedule posts.
3. If channels are connected, call list_brands when the channels belong to brands, and name the channels grouped by brand.
4. Offer one next step: draft a first post, or plan next week's posts.
5. Create, change or delete nothing unless the user asks.
