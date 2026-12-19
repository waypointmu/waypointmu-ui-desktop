// SPDX-License-Identifier: GPL-3.0-or-later
// An error of the workbench in the words of what the player can do about it (the code decides the words).
import { GmppError, type GmppErrorCode } from '../../gmppBridge';
import { sayError } from '../shared';
import type { WbError } from './store';

export const words = (e: WbError): string => sayError(new GmppError({ code: e.code as GmppErrorCode, message: e.message }));
