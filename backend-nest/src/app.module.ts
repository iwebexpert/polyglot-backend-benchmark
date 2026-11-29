import { Module } from '@nestjs/common';

import { CalculatorController } from './api/calculator.controller.js';
import { ProgramsController } from './api/programs.controller.js';
import { ProgramsStore } from './programs.store.js';

@Module({
  controllers: [ProgramsController, CalculatorController],
  providers: [ProgramsStore],
})
export class AppModule {}
