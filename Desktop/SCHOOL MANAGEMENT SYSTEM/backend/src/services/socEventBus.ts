import { EventEmitter } from 'node:events';
import { redactSensitiveMetadata } from './auditService.js';

export interface SocStreamPayload {
  type: 'SECURITY_EVENT' | 'SECURITY_ALERT' | 'INCIDENT_UPDATE' | 'APPROVAL_UPDATE';
  schoolId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

class SocEventBus extends EventEmitter {
  publish(payload: SocStreamPayload): void {
    const safe: SocStreamPayload = {
      ...payload,
      data: redactSensitiveMetadata(payload.data),
    };
    this.emit('soc_event', safe);
  }
}

export const socEventBus = new SocEventBus();
socEventBus.setMaxListeners(100);
