import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags, ApiUnprocessableEntityResponse } from '@nestjs/swagger';

import { calculate } from '../mortgage/index.js';
import { ProgramsStore } from '../programs.store.js';
import { CalculateRequest, CalculateResponse, ErrorModel, toApplication, toOffer } from './contract.js';

@ApiTags('Calculator')
@Controller('calculate')
export class CalculatorController {
  constructor(private readonly store: ProgramsStore) {}

  @Post()
  @HttpCode(200) // Nest answers POST with 201 by default; this endpoint creates nothing
  @ApiOperation({
    operationId: 'calculate-offers',
    summary: 'Calculate mortgage offers',
    description:
      'Calculates an offer for every program.\n\n' +
      'Invalid input is rejected with **422** in one error format, in two stages:\n' +
      '1. **Structure** (Zod schema): required fields, types, string patterns, ' +
      '`termYears` range, `propertyType` values, unknown fields.\n' +
      '2. **Business rules** (domain code): `price > 0`, `downPayment < price`.\n\n' +
      'An unavailable program is **not** an error: its offer has `available: false`, ' +
      'no `payment` and a list of `reasons`.',
  })
  @ApiOkResponse({ standardSchema: CalculateResponse })
  @ApiUnprocessableEntityResponse({ description: 'Invalid input', standardSchema: ErrorModel })
  calculate(@Body({ schema: CalculateRequest }) body: CalculateRequest): CalculateResponse {
    const offers = calculate(toApplication(body), this.store.list());
    return { offers: offers.map(toOffer) };
  }
}
