import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { ProgramsStore } from '../programs.store.js';
import {
  ErrorModel,
  Program,
  ProgramId,
  ProgramList,
  toProgram,
  toTermsUpdate,
  UpdateProgramRequest,
} from './contract.js';

@ApiTags('Programs')
@Controller('programs')
export class ProgramsController {
  constructor(private readonly store: ProgramsStore) {}

  @Get()
  @ApiOperation({
    operationId: 'list-programs',
    summary: 'List bank programs',
    description: 'Returns all bank programs with their current terms and eligibility conditions.',
  })
  @ApiOkResponse({ standardSchema: ProgramList })
  list(): ProgramList {
    return { programs: this.store.list().map(toProgram) };
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'update-program',
    summary: 'Update program terms',
    description:
      'Changes the interest rate and/or the minimum down payment. ' +
      'Fields that are not sent stay unchanged. New terms apply to subsequent calculations.',
  })
  @ApiOkResponse({ standardSchema: Program })
  @ApiNotFoundResponse({ description: 'Program not found', standardSchema: ErrorModel })
  @ApiUnprocessableEntityResponse({ description: 'Invalid input', standardSchema: ErrorModel })
  update(
    @Param('id', { schema: ProgramId }) id: string,
    @Body({ schema: UpdateProgramRequest }) body: UpdateProgramRequest,
  ): Program {
    return toProgram(this.store.updateTerms(id, toTermsUpdate(body)));
  }
}
