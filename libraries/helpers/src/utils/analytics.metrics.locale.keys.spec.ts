// Guards the names on the Analytics page and the post statistics window (specs
// 051 and 072). Each provider returns them in English, and metricLabel reads them
// through an analytics_<family>_<slug> key, so a key missing from a language shows
// the provider's English there. Every offered language carries each key, because
// keys in en and ar alone would drop the other six to English.
import * as fs from 'fs';
import * as path from 'path';
import { languages } from '@gitroom/react/translation/i18n.config';

const LOCALES_DIR = path.join(
  __dirname,
  '../../../react-shared-libraries/src/translation/locales'
);

const readLocale = (lng: string) =>
  JSON.parse(
    fs.readFileSync(path.join(LOCALES_DIR, lng, 'translation.json'), 'utf8')
  );

// [slug, en, ar]
const METRICS = [
  ['page_impressions', 'Media reach', 'وصول الوسائط'],
  ['posts_engagement', 'Post engagement', 'التفاعل مع المنشورات'],
  ['page_followers', 'New followers', 'متابعون جدد'],
  ['media_views', 'Media views', 'مشاهدات الوسائط'],
  ['follower_count', 'New followers', 'متابعون جدد'],
  ['followers', 'Followers', 'المتابعون'],
  ['reach', 'Reach', 'الوصول'],
  ['views', 'Views', 'المشاهدات'],
  ['likes', 'Likes', 'الإعجابات'],
  ['comments', 'Comments', 'التعليقات'],
  ['shares', 'Shares', 'المشاركات'],
  ['saves', 'Saves', 'مرات الحفظ'],
  ['replies', 'Replies', 'الردود'],
  ['page_views', 'Page views', 'مشاهدات الصفحة'],
  ['clicks', 'Clicks', 'النقرات'],
  ['engagement', 'Engagement', 'التفاعل'],
  [
    'organic_followers',
    'New followers, not from ads',
    'متابعون جدد من غير الإعلانات',
  ],
  ['paid_followers', 'New followers from ads', 'متابعون جدد من الإعلانات'],
  ['reposts', 'Reposts', 'إعادات النشر'],
  ['quotes', 'Quotes', 'الاقتباسات'],
  ['impression', 'Impressions', 'مرات الظهور'],
  ['bookmark', 'Bookmarks', 'العلامات المرجعية'],
  ['like', 'Likes', 'الإعجابات'],
  ['quote', 'Quotes', 'الاقتباسات'],
  ['reply', 'Replies', 'الردود'],
  ['retweet', 'Reposts', 'إعادات النشر'],
  ['impressions', 'Impressions', 'مرات الظهور'],
  ['pin_clicks', 'Pin clicks', 'نقرات الدبابيس'],
  ['pin_click_rate', 'Pin click rate', 'معدل النقر على الدبابيس'],
  ['following', 'Following', 'الحسابات المتابعة'],
  ['recent_comments', 'Recent comments', 'التعليقات الأخيرة'],
  ['recent_likes', 'Recent likes', 'الإعجابات الأخيرة'],
  ['recent_shares', 'Recent shares', 'المشاركات الأخيرة'],
  ['total_likes', 'Total likes', 'إجمالي الإعجابات'],
  ['videos', 'Videos', 'الفيديوهات'],
  ['estimated_minutes_watched', 'Minutes watched', 'دقائق المشاهدة'],
  ['average_view_duration', 'Average view duration', 'متوسط مدة المشاهدة'],
  [
    'average_view_percentage',
    'Average percentage viewed',
    'متوسط نسبة المشاهدة',
  ],
  ['subscribers_gained', 'Subscribers gained', 'المشتركون الجدد'],
  ['subscribers_lost', 'Subscribers lost', 'إلغاءات الاشتراك'],
  ['website_clicks', 'Website clicks', 'نقرات الموقع'],
  ['phone_calls', 'Phone calls', 'المكالمات الهاتفية'],
  ['direction_requests', 'Direction requests', 'طلبات الاتجاهات'],
  [
    'desktop_map_views',
    'Map views on desktop',
    'مشاهدات الخريطة على الكمبيوتر',
  ],
  ['mobile_map_views', 'Map views on mobile', 'مشاهدات الخريطة على الجوال'],
  ['interactions', 'Interactions', 'التفاعلات'],
  ['accounts_engaged', 'Accounts engaged', 'الحسابات المتفاعلة'],
  ['follows', 'Follows', 'المتابعات الجديدة'],
  ['profile_visits', 'Profile visits', 'زيارات الملف الشخصي'],
  ['story_navigation', 'Story navigation', 'التنقل في القصص'],
  ['profile_activity', 'Profile activity', 'نشاط الملف الشخصي'],
  ['average_seconds_watched', 'Average watch time', 'متوسط وقت المشاهدة'],
  ['minutes_watched', 'Minutes watched', 'دقائق المشاهدة'],
  ['skip_rate', 'Skip rate', 'معدل التخطي'],
  ['plays', 'Plays', 'مرات التشغيل'],
  ['clicks_by_type', 'Clicks by type', 'النقرات حسب النوع'],
  ['reactions', 'Reactions', 'ردود الفعل'],
  ['favorites', 'Favorites', 'المفضلة'],
  ['bookmarks', 'Bookmarks', 'العلامات المرجعية'],
  ['retweets', 'Reposts', 'إعادات النشر'],
  ['outbound_clicks', 'Outbound clicks', 'النقرات الخارجية'],
  ['recasts', 'Recasts', 'إعادات النشر'],
  ['score', 'Score', 'النقاط'],
  ['upvotes', 'Upvotes', 'الأصوات المؤيدة'],
  ['downvotes', 'Downvotes', 'الأصوات المعارضة'],
  ['upvote_ratio', 'Upvote ratio', 'نسبة الأصوات المؤيدة'],
  ['sent', 'Sent', 'الرسائل المرسلة'],
  ['bounces', 'Bounces', 'الرسائل المرتدة'],
  ['boosts', 'Boosts', 'إعادات النشر'],
  ['reblogs', 'Reblogs', 'إعادات التدوين'],
  ['notes', 'Notes', 'الملاحظات'],
  ['unique_impressions', 'Unique impressions', 'مرات الظهور الفريدة'],
] as const;

// A split's title ("Content type") and its parts ("Reels") have families of their
// own: the reaction "Like" and the metric "Likes" would share a key otherwise.
const SPLITS = [
  ['content_type', 'Content type', 'نوع المحتوى'],
  ['audience', 'Audience', 'الجمهور'],
  ['click_type', 'Clicks', 'النقرات'],
  ['reaction', 'Reactions', 'ردود الفعل'],
  ['action', 'Actions', 'الإجراءات'],
] as const;

const PARTS = [
  ['posts', 'Posts', 'المنشورات'],
  ['carousels', 'Carousels', 'منشورات متعددة الصور'],
  ['reels', 'Reels', 'ريلز'],
  ['stories', 'Stories', 'القصص'],
  ['ads', 'Ads', 'الإعلانات'],
  ['followers', 'Followers', 'المتابعون'],
  ['non_followers', 'Non-followers', 'غير المتابعين'],
  ['link_clicks', 'Link clicks', 'نقرات الرابط'],
  ['photo_views', 'Photo views', 'مشاهدات الصورة'],
  ['video_plays', 'Video plays', 'مرات تشغيل الفيديو'],
  ['other_clicks', 'Other clicks', 'نقرات أخرى'],
  ['like', 'Like', 'إعجاب'],
  ['love', 'Love', 'حب'],
  ['haha', 'Haha', 'ضحك'],
  ['wow', 'Wow', 'دهشة'],
  ['sad', 'Sad', 'حزن'],
  ['angry', 'Angry', 'غضب'],
  ['tap_forward', 'Tap forward', 'النقر للأمام'],
  ['tap_back', 'Tap back', 'النقر للخلف'],
  ['exit', 'Exit', 'الخروج'],
  ['swipe_forward', 'Swipe forward', 'السحب للأمام'],
  ['bio_link', 'Bio link', 'رابط النبذة'],
  ['call', 'Call', 'اتصال'],
  ['email', 'Email', 'البريد الإلكتروني'],
  ['text', 'Text', 'رسالة نصية'],
  ['directions', 'Directions', 'الاتجاهات'],
  ['other', 'Other', 'أخرى'],
] as const;

// These count new follows per day, not the follower total. The wording of the
// other names is reviewed in a walk; this is decided, so it is pinned apart.
const FOLLOWER_GAINS = [
  'page_followers',
  'follower_count',
  'organic_followers',
  'paid_followers',
];

const key = (slug: string, family = 'metric') => `analytics_${family}_${slug}`;

const NAMES = [
  ...METRICS.map(([slug, en, ar]) => [key(slug), en, ar]),
  ...SPLITS.map(([slug, en, ar]) => [key(slug, 'split'), en, ar]),
  ...PARTS.map(([slug, en, ar]) => [key(slug, 'part'), en, ar]),
];

describe('analytics metric locale keys', () => {
  const locales = Object.fromEntries(
    languages.map((lng) => [lng, readLocale(lng)])
  );

  it('lists the 104 names the providers send, each once', () => {
    expect(new Set(NAMES.map(([name]) => name)).size).toBe(104);
    expect(NAMES).toHaveLength(104);
  });

  // A name never takes a value, so braces would render as they are.
  it.each(languages.flatMap((lng) => NAMES.map(([name]) => [lng, name])))(
    'has %s.%s, with no placeholder',
    (lng, name) => {
      expect(typeof locales[lng][name]).toBe('string');
      expect(locales[lng][name].length).toBeGreaterThan(0);
      expect(locales[lng][name]).not.toContain('{{');
    }
  );

  it.each(NAMES)('names %s "%s" in en and "%s" in ar', (name, en, ar) => {
    expect(locales.en[name]).toBe(en);
    expect(locales.ar[name]).toBe(ar);
  });

  it.each(FOLLOWER_GAINS)('reads %s as new followers', (slug) => {
    expect(locales.en[key(slug)]).toMatch(/^New followers\b/);
    expect(locales.ar[key(slug)]).toMatch(/^متابعون جدد/);
  });
});
