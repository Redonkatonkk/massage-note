import { EmployeeSettlementSharesController } from "./employee-settlement-shares.controller.js";
import { EmployeeSettlementSharesService } from "./employee-settlement-shares.service.js";
import { ExpensesController } from "./expenses.controller.js";
import { ExpensesService } from "./expenses.service.js";
import { FinanceAnalyticsService } from "./finance-analytics.service.js";
import { ClosingSchedulerService } from "./closing-scheduler.service.js";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { StoresModule } from "../stores/stores.module.js";
import { CashSettlementsController } from "./cash-settlements.controller.js";
import { CashSettlementsService } from "./cash-settlements.service.js";
import { ClosingsController } from "./closings.controller.js";
import { ClosingsService } from "./closings.service.js";
import { FinanceQueriesController } from "./finance-queries.controller.js";
import { FinanceQueriesService } from "./finance-queries.service.js";
import { PayrollSettlementsController } from "./payroll-settlements.controller.js";
import { PayrollSettlementsService } from "./payroll-settlements.service.js";
import {
  ClosingDeliveriesController,
  ClosingDeliveryAgentController,
  ClosingDeliveryAgentSettingsController,
} from "./closing-deliveries.controller.js";
import { ClosingDeliveriesService } from "./closing-deliveries.service.js";
import {
  EmployeeSettlementDeliveryAgentController,
  EmployeeSettlementsController,
} from "./employee-settlements.controller.js";
import { EmployeeSettlementsService } from "./employee-settlements.service.js";
import { EmployeeSettlementPaymentsService } from "./employee-settlement-payments.service.js";
import { DailySnapshotSharesController } from "./daily-snapshot-shares.controller.js";
import { DailySnapshotSharesService } from "./daily-snapshot-shares.service.js";

@Module({
  imports: [AuthModule, StoresModule],
  controllers: [
    ExpensesController,
    ClosingsController,
    CashSettlementsController,
    PayrollSettlementsController,
    FinanceQueriesController,
    ClosingDeliveriesController,
    ClosingDeliveryAgentSettingsController,
    ClosingDeliveryAgentController,
    EmployeeSettlementsController,
    EmployeeSettlementSharesController,
    DailySnapshotSharesController,
    EmployeeSettlementDeliveryAgentController,
  ],
  providers: [
    ExpensesService,
    ClosingsService,
    ClosingSchedulerService,
    CashSettlementsService,
    PayrollSettlementsService,
    FinanceQueriesService,
    FinanceAnalyticsService,
    IdempotencyService,
    ClosingDeliveriesService,
    EmployeeSettlementsService,
    EmployeeSettlementSharesService,
    DailySnapshotSharesService,
    EmployeeSettlementPaymentsService,
  ],
  exports: [FinanceQueriesService, CashSettlementsService],
})
export class FinanceModule {}
