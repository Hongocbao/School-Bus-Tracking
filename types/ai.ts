export type AiRole = 'guest' | 'driver' | 'parent' | 'admin';

export interface AiChatTurn {
  role: 'user' | 'model';
  text: string;
}

export interface AiChatMessage extends AiChatTurn {
  id: string;
  imagePreview?: string;
  createdAt: string;
  isError?: boolean;
}

export interface AiScreenContext {
  route: string;
  pageTitle: string;
  role: AiRole;
  shareLabel: string;
  busId?: string;
  busPlate?: string;
  routeName?: string;
  gpsStatus?: string;
  speedKmh?: number;
  tripStatus?: string;
  attendanceSummary?: string;
  childSummary?: string;
  adminSummary?: string;
  activeAlerts?: string[];
  visibleErrors?: string[];
}

export interface AiGuideRequestPayload {
  messages: AiChatTurn[];
  screenContext?: AiScreenContext | null;
  imageBase64?: string | null;
  imageMimeType?: string | null;
}

export interface AiGuideResponsePayload {
  reply: string;
  model?: string;
  error?: string;
}
