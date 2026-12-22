import MNStrings

/// What the App calls the assistant's actions: the title of a confirm card and the line under an answer that
/// carried one out. Every action of `storeActionCatalog` (`apps/api/src/ai/store-action-catalog.ts`) that writes has
/// a name, in the words the App's own pages use for the same thing. The web names only some of them.
nonisolated enum AssistantActions {
    /// An action's name; an unknown one shows its code with spaces.
    static func name(_ operation: String) -> String {
        knownName(operation) ?? operation.replacingOccurrences(of: "_", with: " ")
    }

    static func knownName(_ operation: String) -> String? {
        workName(operation) ?? scheduleName(operation) ?? storeName(operation) ?? catalogName(operation)
            ?? salesName(operation) ?? closingName(operation) ?? payrollName(operation) ?? workBotName(operation)
    }

    /// The older work-record previews' codes too (`operationText` in `apps/web/app/ai-preview-card.tsx`), which a
    /// turn's `result.operation` may still carry.
    private static func workName(_ operation: String) -> String? {
        switch operation {
        case "work_create", "CREATE_WORK_RECORD": tr("新增记工")
        case "work_create_detailed": tr("新增记工及收款")
        case "work_update", "UPDATE_WORK_RECORD": tr("修改记工")
        case "work_save": tr("修改记工及收款")
        case "work_confirm_payment": tr("确认收款")
        case "work_remove", "DELETE_WORK_RECORD": tr("删除记工")
        case "work_restore": tr("恢复记工")
        case "audit_undo": tr("撤销操作")
        default: nil
        }
    }

    private static func scheduleName(_ operation: String) -> String? {
        switch operation {
        case "schedule_save_weekly_dispatch": tr("保存每周排班")
        case "schedule_apply_weekly_dispatch": tr("应用每周排班")
        case "schedule_clock_in": tr("上班打卡")
        case "schedule_clock_out": tr("下班打卡")
        case "schedule_add_row": tr("加入今日表格")
        case "schedule_update_row": tr("修改今日表格员工行")
        case "schedule_reorder": tr("调整员工顺序")
        case "schedule_rank": tr("生成今日员工顺序")
        case "schedule_remove_row": tr("移除排班")
        default: nil
        }
    }

    private static func storeName(_ operation: String) -> String? {
        switch operation {
        case "store_update": tr("修改店铺设置")
        case "store_transfer_owner": tr("转让店主")
        case "store_delete": tr("删除整店")
        case "members_approve_join_request": tr("批准加入申请")
        case "members_reject_join_request": tr("拒绝加入申请")
        case "members_create_employee": tr("新增员工")
        case "members_update_member": tr("修改成员")
        case "members_deactivate_member": tr("停用成员")
        case "members_restore_member": tr("恢复成员")
        default: nil
        }
    }

    private static func catalogName(_ operation: String) -> String? {
        switch operation {
        case "catalog_initialize": tr("初始化项目")
        case "catalog_create_item": tr("新增项目")
        case "catalog_reorder_items": tr("调整项目顺序")
        case "catalog_update_item": tr("修改项目")
        case "catalog_delete_item": tr("删除项目")
        case "catalog_restore_item": tr("恢复项目")
        case "commission_set_default": tr("修改员工默认提成")
        case "commission_set_item": tr("修改员工项目提成")
        default: nil
        }
    }

    private static func salesName(_ operation: String) -> String? {
        switch operation {
        case "lost_customer_create": tr("记录跑客")
        case "lost_customer_update": tr("修改跑客记录")
        case "lost_customer_remove": tr("删除跑客记录")
        case "gift_card_create": tr("记录卖卡")
        case "gift_card_update": tr("修改卖卡记录")
        case "gift_card_remove": tr("删除卖卡记录")
        case "gift_card_restore": tr("恢复卖卡记录")
        case "expense_create": tr("新增店铺支出")
        case "expense_update": tr("修改店铺支出")
        case "expense_revise": tr("变更支出周期规则")
        case "expense_stop": tr("停止周期支出")
        case "expense_period": tr("填写实际支出账单")
        case "expense_clear_period": tr("撤销支出账单覆盖")
        case "expense_remove": tr("删除店铺支出")
        case "expense_restore": tr("恢复店铺支出")
        default: nil
        }
    }

    private static func closingName(_ operation: String) -> String? {
        switch operation {
        case "closing_close": tr("执行日结")
        case "closing_cancel": tr("重新打开营业日")
        case "cash_settle": tr("结清现金")
        case "cash_settle_all": tr("结清全部现金")
        case "cash_reopen": tr("重新打开现金结算")
        case "closing_delivery_batch": tr("批量发送日结")
        case "closing_delivery_member": tr("发送员工日结")
        case "closing_delivery_cancel": tr("取消日结短信")
        default: nil
        }
    }

    private static func payrollName(_ operation: String) -> String? {
        switch operation {
        case "payroll_create": tr("登记工资结算")
        case "payroll_update": tr("修改工资结算")
        case "payroll_remove": tr("删除工资结算")
        case "payroll_restore": tr("恢复工资结算")
        case "settlement_confirm": tr("确认员工结算")
        case "settlement_queue_summary_delivery": tr("发送结算摘要")
        case "settlement_share": tr("生成结算分享链接")
        case "settlement_cancel": tr("取消发送")
        case "settlement_retry": tr("重新发送")
        case "settlement_retry_detail": tr("重新发送明细")
        default: nil
        }
    }

    private static func workBotName(_ operation: String) -> String? {
        switch operation {
        case "work_bot_update_instructions": tr("修改店铺专属说明")
        case "work_bot_create_alias": tr("新增记工黑话")
        case "work_bot_update_alias": tr("修改记工黑话")
        case "work_bot_remove_alias": tr("删除记工黑话")
        case "work_bot_remove_group": tr("解除群绑定")
        case "work_bot_verify_member": tr("核实员工身份")
        case "work_bot_remove_member": tr("解除员工绑定")
        default: nil
        }
    }
}
