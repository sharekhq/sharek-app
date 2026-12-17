export interface PricingInnerInterface {
  current: string;
  month_price: number;
  year_price: number;
  channel?: number;
  posts_per_month: number;
  team_members: boolean;
  community_features: boolean;
  featured_by_gitroom: boolean;
  ai: boolean;
  import_from_channels: boolean;
  image_generator?: boolean;
  image_generation_count: number;
  generate_videos: number;
  clipping_minutes: number;
  automation_runs: number; // comment automation runs a month, one run is one person answered on one post
  public_api: boolean;
  webhooks: number;
  autoPost: boolean;
}
export interface PricingInterface {
  [key: string]: PricingInnerInterface;
}
export const pricing: PricingInterface = {
  FREE: {
    current: 'FREE',
    month_price: 0,
    year_price: 0,
    channel: 0,
    image_generation_count: 0,
    posts_per_month: 0,
    team_members: false,
    community_features: false,
    featured_by_gitroom: false,
    ai: false,
    import_from_channels: false,
    image_generator: false,
    public_api: false,
    webhooks: 0,
    autoPost: false,
    generate_videos: 0,
    clipping_minutes: 0,
    automation_runs: 0,
  },
  STANDARD: {
    current: 'STANDARD',
    month_price: 25,
    year_price: 240,
    channel: 10,
    posts_per_month: 250,
    image_generation_count: 50,
    team_members: false,
    ai: true,
    community_features: false,
    featured_by_gitroom: false,
    import_from_channels: true,
    image_generator: false,
    public_api: true,
    webhooks: 2,
    autoPost: false,
    generate_videos: 5,
    clipping_minutes: 0,
    automation_runs: 1000,
  },
  TEAM: {
    current: 'TEAM',
    month_price: 45,
    year_price: 432,
    channel: 25,
    posts_per_month: 1000,
    image_generation_count: 150,
    community_features: true,
    team_members: true,
    featured_by_gitroom: true,
    ai: true,
    import_from_channels: true,
    image_generator: true,
    public_api: true,
    webhooks: 10,
    autoPost: true,
    generate_videos: 15,
    clipping_minutes: 0,
    automation_runs: 3000,
  },
  PRO: {
    current: 'PRO',
    month_price: 65,
    year_price: 624,
    channel: 50,
    posts_per_month: 1000000,
    image_generation_count: 250,
    community_features: true,
    team_members: true,
    featured_by_gitroom: true,
    ai: true,
    import_from_channels: true,
    image_generator: true,
    public_api: true,
    webhooks: 30,
    autoPost: true,
    generate_videos: 25,
    clipping_minutes: 0,
    automation_runs: 10000,
  },
  ULTIMATE: {
    current: 'ULTIMATE',
    month_price: 245,
    year_price: 2352,
    channel: 200,
    posts_per_month: 1000000,
    image_generation_count: 1000,
    community_features: true,
    team_members: true,
    featured_by_gitroom: true,
    ai: true,
    import_from_channels: true,
    image_generator: true,
    public_api: true,
    webhooks: 10000,
    autoPost: true,
    generate_videos: 100,
    clipping_minutes: 0,
    automation_runs: 30000,
  },
};
