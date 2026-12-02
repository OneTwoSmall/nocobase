/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FlowModel, tExpr } from '@nocobase/flow-engine';
import React from 'react';
import { TencentExmailPanel } from '../components/TencentExmailPanel';

/**
 * Addable block with the Tencent Exmail binding panel.
 *
 * It is registered as a normal block so the panel can also be placed by hand (any page, including the email manager's
 * "Email settings" popup) when the automatic injection into `MailSettingBlockModel` is not available.
 */
export class TencentMailSettingBlockModel extends FlowModel {
  render() {
    return <TencentExmailPanel />;
  }
}

TencentMailSettingBlockModel.define({
  hide: false,
  children: false,
  label: tExpr('Tencent Exmail account'),
});

export default TencentMailSettingBlockModel;
