---

title: Kinds of site
description: The seven kinds of site a Truman study can be, what each looks like, and the features you can turn on or off.
---

# Kinds of site

Every study is one of seven kinds of site. The kind decides how the pages are laid out and which features start switched on. You choose it on the **New study** page, under **What kind of platform is it?**

::: warning The kind is permanent
The kind can't change once the study starts. The features can, in **Settings**.
:::

| Classic                                               | Photo                                                                         | Short posts                                                                                          | Forum                                                                            | Short video                                                            | Video platform                                                           | Live stream                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| ![A classic feed on a phone](/shots/kind-classic.png) | ![A photo app on a phone, with stories across the top](/shots/kind-photo.png) | ![A short-posts app on a phone, with a labeled post and a context note](/shots/kind-short-posts.png) | ![A forum on a phone, with a community, flair, and karma](/shots/kind-forum.png) | ![A short video filling a phone's screen](/shots/kind-short-video.png) | ![A video site on a phone, with a grid of videos](/shots/kind-video.png) | ![A streaming site on a phone, with the channels that are live](/shots/kind-live-stream.png) |

Each picture is the sample content for that kind, as a participant sees it on a phone. Each kind below has a **Try** button that opens that sample, so you can use it yourself. The kinds differ in more than layout: each has its own main color, its own icons, and its own way of starting a post, so two studies don't look like one site with the name changed.

## The seven kinds

### Classic

![A classic feed on a wide screen, with the participant's profile beside the posts](/shots/kind-classic-wide.png)

<TryIt study="classic" name="the Classic sample" sample />

Classic looks like a community feed, such as Facebook or LinkedIn. Posts sit on cards in one column, with the person's name and picture at the top, a count of likes, and a row of buttons along the bottom. Comments are open under each post, so people read and reply without leaving the feed.

It starts with writing posts, comments, likes, flagging, following, blocking, reporting, and notifications. Everything else is off until you turn it on.

### Photo

![A photo app on a wide screen, with a menu down the left and stories across the top](/shots/kind-photo-wide.png)

<TryIt study="photo" name="the Photo sample" sample />

Photo looks like a photo app in a browser, such as Instagram. Square photos fill the column, with icons under each, who liked it, and the caption. Stories run across the top and open full screen. A profile is a grid of photos, and Explore is a grid of photos from people the participant doesn't follow.

On top of what Classic has, it starts with stories, highlights, close friends, places, tagging people, the profile and Explore grids, follower counts, reposts, hashtags, mentions, who to follow, and a page for each post, among others.

### Short posts

![A short-posts app on a wide screen, with trending topics and who to follow](/shots/kind-short-posts-wide.png)

<TryIt study="short-posts" name="the Short posts sample" sample />

Short posts looks like a microblog, such as Bluesky or X. There's a menu of icons down the left, a narrow column of short posts, and small icons with counts under each. People pass posts along or quote them, and replies are on each post's own page.

On top of what Classic has, it starts with a following feed, reposts, quote posts, hashtags, mentions, trending, who to follow, view counts, badges, polls, link posts, context notes, and labels on posts, among others.

### Forum

![A forum on a wide screen, with a list of communities beside the posts](/shots/kind-forum-wide.png)

<TryIt study="forum" name="the Forum sample" sample />

Forum looks like a discussion site, such as Reddit. Each post names its community, has a title, and has votes beside it. People open a post to read its comments, which nest as threads. Communities have their own pages, with a banner, rules, and moderators.

It has up and down votes where the others have likes, and following is off. It starts with spaces (the communities), titles, karma, flair, crossposting, polls, link posts, pinned and locked posts, and a public mod log, among others.

A study can fold comments below a score, as Reddit does. With **Fold comments with a score below** set in the feed settings, or `feed: { foldBelow: -3 }` in `study.yaml`, a comment whose ups minus downs is below that shows only who wrote it, when, "Comment hidden for its score.", and a **Show** button. Its replies fold with it. It's folded for its author too. Pressing Show is `content.unfolded` in `events.csv`, and `folded_comment_ids` in `impressions.csv` says which comments were folded when shown. Posts never fold.

### Short video

![A short-video site on a wide screen, with one tall video in the middle and a menu down the left](/shots/kind-short-video-wide.png)

<TryIt study="short-video" name="the Short video sample" sample />

Short video looks like a short-video app, such as TikTok or Reels. One video fills the screen and plays by itself, and swiping up goes to the next. On a computer, the arrow keys or the scroll wheel do the same. The author, likes, comments, save, and share run down the right side, and what the post says is along the bottom. Comments slide up over the video, which keeps playing. A tap on the video pauses it.

Videos start without sound, because browsers don't allow sound until someone taps the page. One tap on **Tap for sound** turns it on for every video after. In **Settings**, **How do videos get their sound?** can instead ask for a tap before the first video, so sound is on from the start.

Posts here should be videos. See [Pictures and videos](/guide/posts-and-cast#pictures-and-videos) for how to add them. A post with a photo shows the photo, and one with only words shows them on a colored card, so nothing goes missing.

It starts with likes, comments, saving, sharing, following, the profile and Explore grids, hashtags, mentions, and messages off until you turn them on. Moderation is off too.

The sample content is nine short science clips cut from NASA's public-domain footage: a solar flare, Perseverance landing on Mars, the Artemis I launch, Earth from the space station, and more. Each post credits NASA. Their sound is replaced with soft music, so **Tap for sound** has something to play.

### Video platform

![A video site on a wide screen, with a grid of thumbnails and a menu down the left](/shots/kind-video-wide.png)

<TryIt study="video-platform" name="the Video platform sample" sample />

Video platform looks like a video site, such as YouTube. Home is a grid of thumbnails, each with the video's length, its title, the channel, and its views. Pressing one opens its page: the video starts, with the title, the channel with a **Subscribe** button, likes, the description, and comments under it.

**Up next** runs down the side. It's the rest of the feed, in the order you set for the feed, so what a participant is "recommended" is in your hands, and can differ by condition. When a video ends, the next one starts after a five-second countdown, which they can cancel, or they can turn **Autoplay** off. Your data records how each video was opened: from the grid (`feed`), from Up next (`upNext`), or by itself (`autoplay`), in `content.opened`. Subscribing is following, so it's `actor.followed`.

Posts here should be videos with titles. See [Pictures and videos](/guide/posts-and-cast#pictures-and-videos) for adding them.

The sample content is seven NASA science videos with made-up channels, credited in each description. Their sound is replaced with soft music.

#### Pre-roll ads

An ad can play before a video, in the player, as on video sites. It says **Ad** and who it's from, counts down how long is left, has **Visit site** if you give it a link, and shows **Skip in 5** until it can be skipped. When it ends or is skipped, the video starts.

In **Settings**, under **Pre-roll ads**:

- **How often**: no ads, before every video, or before every 2nd, 3rd, 4th, or 5th video someone opens in a visit.
- **Skipping**: straight away, after a number of seconds, or never.
- **The ads**: press **Add an ad (MP4)**, then give each one its advertiser, its label (such as "Ad" or "Sponsored"), and where **Visit site** goes. Each ad can play in all conditions or only some. A condition's ads take turns.

A condition can have its own **Pre-roll ads** and **Pre-roll ads can be skipped**, under **Settings that differ in this condition**, so you can compare ads that can be skipped with ones that can't. Any video can also be set to always or never have one, in its **Details** in the builder.

Your data has a `preroll.watched` event for each ad someone saw: how long it played, whether and when they skipped, whether they pressed Visit site, and whether the sound was on. The sample has an ad before every second video, for two made-up advertisers.

Pre-roll ads are only for Video platform. On every other kind, an ad is a post with an **Ad label** in its details. Give it a video and it's a video ad in the feed, as on Facebook or Instagram.

Photo, Short posts, and Forum also start with the moderation features on: removing, warning, banning, answering flags and reports, and automatic rules. They do nothing until you write some moderation. See [Moderation](/guide/moderation).

### Live stream

![A streaming site on a wide screen, with live channels and how many are watching each](/shots/kind-live-stream-wide.png)

<TryIt study="live-stream" name="the Live stream sample" sample />

Looks like a streaming site, such as Twitch. Home lists channels: the live ones first, each with a picture of the stream, its title, its category, and how many are watching, then the ones that are offline. A channel opens on its stream, with the channel's name and a Follow button under it. There's no feed of posts.

A stream is a video you upload, played as if it were happening now:

- **It can't be paused, dragged back, or sped up.** A participant can change the sound, turn captions on or off, and go full screen.
- **You decide what's on at each visit.** A post becomes a stream when you give it a visit. In the builder, open the post and tick **This video is a live stream**. In `posts.csv`, fill in `streamVisit`.
  - **On which visit:** 1 is the first time they come, 2 the next time they come back after a break, and so on. A break is 30 minutes away, unless your study's `study.yaml` sets `visitGapMinutes`.
  - **Minutes in when they arrive:** 12 means they walk in 12 minutes into it. A negative number means it hasn't started, and its channel counts down.
  - **Viewers at the start and at the end:** the count drifts from one to the other, with a little wobble.
  - **Category:** such as "Just chatting".
- **It runs on the real clock from there.** Arrive 12 minutes in, stay 10, and it's 22 minutes in. Leave and come back, or reload, and it has moved on. When the video ends, the stream is over and its channel says it's offline.
- **A stream is on one visit.** To show the same video on two visits, add it as two posts.
- **A stream's video can be up to an hour and 1 GB,** as an H.264 MP4. It needs a title.
- **What's recorded:** when they opened a live channel and how far into the stream it was, and when they were last on it with the tab in front, in `stream_spells.csv`. Following a channel is recorded as following always is.

A visit you gave no stream has every channel offline. Checking your study warns you if that's the first visit.

#### Chat

A chat runs beside each stream. The lines you script go by in step with the video, the participant can join in, and people in your cast can answer them.

- **You can write the chat in the builder.** Open a stream's **Details** and press **Edit its chat**. You get the video, the chat as it stands at the video's moment, and every line by time. [A live stream study](/guide/live-streams) walks through it.
- **Or script it** in a sheet, `chat.csv`: which stream (`stream`, the post's id), who says it (`actor`), how far into the stream (`seconds`, such as `90` or `1:30`), and what they say (`text`). A `condition` column limits a line to some conditions. A stream can have up to 5,000.
- **Someone who arrives partway through** sees the last 30 seconds of chat, and then each line as the stream reaches it.
- **The participant's own lines** can be up to 200 characters, and show at once.
- **Answers** are beats. A beat can wait for the participant to chat, or for a moment in the stream. See [Making things happen](/guide/beats).
- **Hearts.** A participant can send hearts, which float up over the video. Each is recorded.
- **Report and Block** are on a menu on each line, where your study has those turned on.
- **A moderator in your cast** has a Mod mark beside their name.
- **What's recorded:** each line the participant sends, with how far into the stream it was, each heart, and each line they tried to send while timed out or inside slow mode's gap. Which scripted lines they could have seen follows from when they were on the stream.

`chat.csv` is uploaded with your other sheets or kept in your study's folder. Uploading it again gives each stream in it the new lines in place of its old ones, including lines written in the builder. A moderator in your cast can remove a line, time someone out, pin a message, and turn on slow mode. See [Moderating a stream's chat](/guide/beats#moderating-a-stream-s-chat). Automatic rules, posts held for approval, and appeals don't apply to chat.

This kind of site is one participant to a world.

## On a phone

Most participants will be on a phone, so every kind of site is laid out for one, the way that kind of app is. You don't set any of this. It happens on any screen narrower than a tablet's, in a browser or in [the phone app](/guide/mobile-app).

- **Sections run along the bottom,** as tabs, and the site's name is at the top.
- **The bars slide away going down the page, and come back going up,** so the posts have the screen. Near the top of a page they always show. Short video keeps its bars, since it shows one video at a time.
- **Writing a post fills the screen,** with **Post** in the top corner, where the keyboard can't cover it. Each kind words it its own way: "Create post" on Classic, "New post" on Photo, a title and a community on Forum.
- **Some kinds start a post from their own bars:** a round button over the posts on Short posts, a **Create** tab in the bottom bar on Forum and Video platform, and a plus in the top corner on Photo.
- **On a post's own page, the box to reply is fixed to the bottom of the screen,** and the tabs are hidden there. The same goes for a conversation in Messages. Short video's comments slide up on a sheet instead.
- **Notifications have chips across the top** to narrow the list: All, Replies, Reactions, Follows, and Moderation. A chip only shows when there's something under it. Each press is recorded as `notifications.filtered`.
- **Forum has one tab, Inbox,** for notifications and messages together, so its bottom bar fits.
- **There's a settings page,** from a cog on the participant's own profile. Its top lines open the study's real pages, such as Edit profile and the rules. The lines under them are for show, like the rest of [what's for show](#menus-and-small-print-for-show), and you can hide them.

The pictures at the top of this page are the samples on a phone. To see one for yourself, open its **Try** button on your phone.

## Choosing

On the **New study** page, each card shows the same sample post drawn the way that kind draws it, which makes them easy to compare. Press **Read more** on a card for a description and the full list of **What people can do**. If you still can't decide, **Help me decide** asks six questions about how the platform works and suggests a card:

- Do people belong to communities, each with its own page?
- Is someone broadcasting live, with people watching as it happens?
- Is every post a short video, watched one at a time?
- Are posts videos, each opened on its own page with more to watch beside it?
- Is every post a photo?
- Are posts short, and passed along with reposts?

Answer no to all six and it suggests Classic.

Choosing **Sample content** on the same page copies in made-up people and posts that use what that kind has, so you can see it working before you write anything. Each sample also has a few [beats](/guide/beats): someone sends a hello as you arrive and a couple of people follow you, so Messages and Notifications have something in them. They're on the Beats page, to change or delete like the rest.

## Turning features on and off

The kind only sets where you start. To change what the site has, press **Settings** in the builder. The **Study and platform** card has a list under **What's on this platform?** with a tick box for each feature. Untick **Comments** and nobody can comment. Tick **Direct messages** and participants get a Messages page.

The same card has:

- **Name of the site**, which is what participants see as the name of the platform
- **What kind of platform is this?** with **Mixed** (posts can have text, a photo, or both), **Photo** (every post needs a photo), or **Text** (posts can't have photos)
- **Light or dark?** Classic, Forum, and Video platform start light, and Photo, Short posts, Short video, and Live stream start dark. Either way it's the same for every participant, unless you choose **Whatever their device uses**.
- **Main color**, for the site's name, links, and buttons. Each kind comes with its own: blue for Classic, pink for Photo, teal for Short posts, orange for Forum, violet for Short video, green for Video platform, and a deep blue for Live stream. Pick another to match your logo, or to make two of your studies look like different sites.
- **How do comment boxes appear?** with **Always open** or **After pressing Reply**
- **The most a participant can write in a post or comment**. A short posts site might use 280.

Press **Save changes** on the card when you're done.

### Menus and small print for show

A real site has more on the page than posts: a search box, a long menu, a place for messages in the corner, and small print such as About and Help. Each kind of site draws these the way that kind of platform does, so the study looks like a site people have been using.

Most of it is only for show. Pressing one shows a short note that it isn't available right now, as a real site does when part of it is down. The press is recorded as a `decor.pressed` event, with what was pressed and the page they were on. See [Your data](/guide/data). With [site pages](#site-pages) on, About, Help and the other controls that name a written page open it instead, and Marketplace, Video, Events and nine others open a [preview page](#preview-pages).

Some become real when your study has the page for them. Then they open it, and aren't for show any more.

**Choosing what's shown.** Under the list of features, the **Study and platform** card has **What's shown for show?** It lists everything your kind of site draws, grouped by where on the page it is.

- Untick anything you don't want.
- Under **Your own**, type a name, such as "Coupons", and press **Add**. It goes in the site's menu with its first letter as its icon. You can add up to 8.

To have none of it, untick **Menus and small print for show** under **What's on this platform?**

Here is what each kind draws.

**Classic**

| Where           | What                                    | Becomes real                                                                 |
| --------------- | --------------------------------------- | ---------------------------------------------------------------------------- |
| Top bar         | Search box, Video, Marketplace, Menu    |                                                                              |
| Menu            | Memories, Events, Marketplace, See more |                                                                              |
| Menu            | Friends                                 | Opens Explore when the study has trending, who to follow, or an Explore grid |
| Menu            | Groups                                  | Opens Communities when spaces are on                                         |
| Menu            | Saved                                   | Opens their own page, where saved posts are, when saving is on               |
| Post box        | Live video, Feeling                     |                                                                              |
| Beside the feed | Contacts                                |                                                                              |
| Corner          | Messaging                               |                                                                              |
| Small print     | Advertising, Ad Choices, Cookies, More  |                                                                              |
| Small print     | Privacy                                 | Opens the privacy page when the study has one                                |
| Small print     | Terms                                   | Opens the terms page when the study has one                                  |

**Photo**

| Where       | What                                               | Becomes real                                  |
| ----------- | -------------------------------------------------- | --------------------------------------------- |
| Menu        | Reels, Also from us                                |                                               |
| Menu        | More                                               | Opens their settings page                     |
| Corner      | Messages                                           |                                               |
| Small print | About, Help, Press, API, Jobs, Locations, Language |                                               |
| Small print | Privacy                                            | Opens the privacy page when the study has one |
| Small print | Terms                                              | Opens the terms page when the study has one   |

**Short posts**

| Where           | What                                                   | Becomes real                                                   |
| --------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| Beside the feed | Search box                                             |                                                                |
| Menu            | Lists                                                  |                                                                |
| Menu            | Bookmarks                                              | Opens their own page, where saved posts are, when saving is on |
| Menu            | Settings                                               | Opens their settings page                                      |
| Corner          | Chat                                                   |                                                                |
| Small print     | About, Help, Accessibility, Ads info, Blog, Developers |                                                                |
| Small print     | Terms                                                  | Opens the terms page when the study has one                    |
| Small print     | Privacy                                                | Opens the privacy page when the study has one                  |

**Forum**

| Where       | What                                     | Becomes real                                                                 |
| ----------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| Top bar     | Search box                               |                                                                              |
| Menu        | Answers, All, About, Help, Blog, Careers |                                                                              |
| Menu        | Popular                                  | Opens Explore when the study has trending, who to follow, or an Explore grid |
| Corner      | Chat                                     |                                                                              |
| Small print | Accessibility                            |                                                                              |
| Small print | Rules                                    | Opens the rules page when the study has one                                  |
| Small print | Privacy Policy                           | Opens the privacy page when the study has one                                |
| Small print | User Agreement                           | Opens the terms page when the study has one                                  |

**Short video**

| Where       | What                            | Becomes real                                                                 |
| ----------- | ------------------------------- | ---------------------------------------------------------------------------- |
| Top bar     | LIVE                            |                                                                              |
| Menu        | Shop                            |                                                                              |
| Menu        | Friends                         | Opens Explore when the study has trending, who to follow, or an Explore grid |
| Menu        | More                            | Opens their settings page                                                    |
| Small print | Company, Programs, Help, Safety |                                                                              |
| Small print | Terms                           | Opens the terms page when the study has one                                  |
| Small print | Privacy                         | Opens the privacy page when the study has one                                |

**Video platform**

| Where       | What                                    | Becomes real                                                                 |
| ----------- | --------------------------------------- | ---------------------------------------------------------------------------- |
| Top bar     | Search box                              |                                                                              |
| Menu        | Shorts, History                         |                                                                              |
| Menu        | Subscriptions                           | Opens Explore when the study has trending, who to follow, or an Explore grid |
| Menu        | Watch later                             | Opens their own page, where saved posts are, when saving is on               |
| Small print | About, Press, Creators, Advertise, Help |                                                                              |
| Small print | Terms                                   | Opens the terms page when the study has one                                  |
| Small print | Privacy                                 | Opens the privacy page when the study has one                                |

**Live stream**

| Where       | What                   | Becomes real                                  |
| ----------- | ---------------------- | --------------------------------------------- |
| Top bar     | Search box             |                                               |
| Menu        | Browse, Esports, Music |                                               |
| Small print | About, Help            |                                               |
| Small print | Community Guidelines   | Opens the rules page when the study has one   |
| Small print | Terms                  | Opens the terms page when the study has one   |
| Small print | Privacy                | Opens the privacy page when the study has one |

Every kind also has six lines for show on the participant's settings page: Privacy and security, Notifications, Appearance, Languages, Accessibility, and Help. With [site pages](#site-pages) on, the settings pages of that kind of site take their place, and only Help is left for show.

On every kind, the search box goes to a hashtag's page when hashtags are on, and the corner opens **Messages** when direct messages are on.

A feature can also differ between conditions, so likes can be on in one condition and off in another. See [Conditions](/guide/conditions).

The builder also warns you about leftovers, such as written comments that won't show because comments are off in a condition.

### Site pages

About, Help, Careers, Terms, Privacy and the other small print can open pages that look like the rest of the site, instead of the note that they aren't available. Turn them on under **Site pages** in the builder, with **Open written pages from About, Help, and the rest**. New studies start with it on.

Each page starts with wording that suits your kind of site, with your site's name in it, and says nothing about data. You can change a page for every condition or for one, hide it, or go back to the default. Hiding a page also takes away every control that opens it. Every settings page gets an **About** line that opens the About page.

A saved version keeps the pages it was saved with. Participants see them once a version with them is saved and launched, and people already in a study stay on the version they joined. Opening a page is recorded as `site_page.opened`, and leaving it as `site_page.left`, with how long it was on screen and how far down they scrolled. Terms and privacy pages your study set with `site.terms` and `site.privacy` show whether this is on or not.

#### Settings pages

With site pages on, the participant's settings page is laid out as your kind of site lays out its own, with a line for each of its settings pages. Under the lines that open real pages, such as Edit profile and the rules, come these:

| Kind           | The settings page is called | Its settings pages                                                                                    |
| -------------- | --------------------------- | ----------------------------------------------------------------------------------------------------- |
| Classic        | Settings & privacy          | Audience, Your activity, Ad preferences, Notifications, Display, Language                             |
| Short posts    | Settings                    | Your account, Privacy and safety, Notifications, Accessibility, display and languages, Ad preferences |
| Photo          | Settings and activity       | Account privacy, Close friends, Hidden words, Notifications, Ad preferences                           |
| Forum          | Settings                    | Your account, Feed preferences, Notifications, Privacy and safety, Ad preferences                     |
| Live stream    | Settings                    | Your account, Notifications, Privacy and safety, Chat                                                 |
| Short video    | Settings and privacy        | Your account, Account privacy, Notifications, Content preferences, Display, Ad preferences            |
| Video platform | Settings                    | Your account, Notifications, Playback, Privacy and safety, Ad preferences                             |

Each has switches and choices, made up and generic, and none says anything about data. **A participant's choice is remembered and shown when they come back, and changes nothing else on the site.** Each change is recorded as `site_page.setting_changed`, and the export's `site_settings.csv` lists every participant's final settings. See [Your data](/guide/data).

In the builder, they're under **Settings** on the **Site pages** page. You can change a page's groups, switches and choices for every condition or one, hide it, or go back to the default. A setting's key can't be changed once it's saved, because choices are remembered by key. With menus and small print for show off in a condition, it has no settings pages.

**The debrief.** A participant who turned a setting off should learn that it did nothing. So Truman adds a paragraph: "Some settings on {site}, such as {settings}, were part of the study and didn't change anything on the site, for you or anyone else." `{settings}` is the names of the settings pages they had. It's shown at the end of the last page of text after the feed, or else in the exit message. An exit that sends people to your survey doesn't show a message, so then you need a page after the feed, or to say where your survey tells them, in **Where your survey tells them instead** under **Debrief**. Until then, the draft can't be saved as a version. You can reword the paragraph, for every condition or one, but not hide it. See [Consent, surveys, and debriefing](/guide/flow#debriefing).

#### Ads: why am I seeing this ad

With site pages on, an ad's label ("Sponsored", or what you called it) is a button with a small ⓘ. It opens a sheet that names who the ad is from, says why it's shown, and links to **Ad preferences**. A pre-roll ad's label does the same, and the ad and its skip countdown wait until the sheet is closed. Every kind of site has it except Live stream, which has no posts or pre-roll ads. Video platform and Short video, which never drew a post's ad label before, draw it now, with site pages on, in a version saved since this came in. A study already running keeps its look until you save a new version.

The default explanation is "Businesses pay {site} to show ads, and that helps keep {site} free. You can choose topics you'd like to see fewer ads about in Ad preferences." It says nothing about data. Rewrite it under **Written pages** on the **Site pages** page, for every condition or one, or hide it in a condition to have no explanation there. An ad can have words of its own: **Why this ad** in a post's details, an `adWhy` column in `posts.csv`, or **Why this ad (optional)** under a pre-roll ad in **Settings**. The ad's words replace the page's, but hiding the page still removes the button.

**Ad preferences** is a settings page with eight switches for topics, such as "Food and drink" and "Travel", all on. It shows in a condition only where ads can: with the **Ads** feature on, or with pre-roll ads. It changes nothing on the site, and is recorded and exported like other settings pages, and listed in the debrief. If you hide Ad preferences in a condition, reword `ad-why` there too, since the default text tells people to go to Ad preferences: the sheet leaves its link out, but the words still name it. Each time the sheet opens, `ad.why_opened` is recorded. See [Your data](/guide/data).

#### Preview pages

With site pages on, Marketplace, Video, Events and the other controls that are only for show open a page that looks like the real feature, instead of the note. It has a banner ("Marketplace is new, and we're still building it. Here's an early look."), sample items, and, when a participant presses an item, a view of it with buttons such as **Message seller**. A button only says that it isn't open yet. Nothing on a preview page works: Marketplace never sells anything and Video never becomes a second feed.

| Page        | Kind of site and control          | Look       | Buttons              |
| ----------- | --------------------------------- | ---------- | -------------------- |
| Marketplace | Classic: the top bar and the menu | Cards      | Message seller       |
| Video       | Classic                           | Thumbnails | Watch                |
| Events      | Classic                           | List       | Interested, Going    |
| Reels       | Photo                             | Thumbnails | Watch                |
| Lists       | Short posts                       | List       | Follow list          |
| Browse      | Live stream                       | Thumbnails | Watch                |
| Esports     | Live stream                       | Thumbnails | Watch                |
| Music       | Live stream                       | Thumbnails | Listen               |
| LIVE        | Short video                       | Thumbnails | Watch                |
| Shop        | Short video                       | Cards      | Buy now, Add to cart |
| Shorts      | Video platform                    | Thumbnails | Watch                |

**Each page's look comes with it.** You change the words, the items and the buttons, not whether it's cards, thumbnails or a list. Memories and History keep their note, because made-up items there would claim to be the participant's own past, and so do the other controls that only look like something, such as Forum's Answers and All.

**Items.** Each page starts with twelve default items: generic, plainly made up, and each a large emoji on a colored tile, since there are no photos. They're "by" people from your cast. Under **Preview pages** on the **Site pages** page you can add items of your own, with a picture, for every condition or one, and change the banner, button labels and note, or hide the page. A condition that has none of your own items gets the defaults, so to have a condition see nothing, hide the page there. The builder lists only your own items, not the unchanged defaults. With a Claude key, **Draft items from the cover story** has an agent write twelve items from your About page, consent page and site name. It opens the draft's **Agent** page, and what it adds is for you to read and edit before you save a version.

A version saved before this has no preview pages, so its controls still show the note. Hiding a page in a condition takes away every control that opens it there. A participant opening a page, each item, and each button is recorded (`site_page.opened`, `site_page.item_opened`, `site_page.action_pressed`). See [Your data](/guide/data).

**Known gap.** On a phone, the Classic look has no Marketplace tab or side menu, so Marketplace, Video and Events can't be reached there. It was already like this.

If you write studies as files, the pages are files in a `site-pages/` folder. How to write them is in [the templates README](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/templates/README.md#written-site-pages), with settings pages and the debrief under [Settings pages](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/templates/README.md#settings-pages), and preview pages and their items under [Preview pages](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/templates/README.md#preview-pages).

## A few features worth knowing about

- **Direct messages** are off in every kind until you turn them on. They're between the participant and one person in the cast.
- **Spaces** are communities that posts belong to. Once they're on, a **Spaces** button appears in the builder. **Stories** get a **Stories** button the same way.
- **Ads** are posts you mark with a label such as Sponsored. Clicking their link is recorded.
- **Adult content tags** cover a post until someone clicks it. There's no age check, so talk to your IRB first.

## The feed

The **Feed** card in Settings controls how the feed behaves for everyone: **How long is the study? (days)**, **What order is the feed in?**, how far back the feed reaches, and the like counts posts start with.

None of these have hidden defaults copied from a real platform. If your study doesn't turn a behavior on, it doesn't happen. Whatever you chose is saved with the version, so you can report it in your methods.
