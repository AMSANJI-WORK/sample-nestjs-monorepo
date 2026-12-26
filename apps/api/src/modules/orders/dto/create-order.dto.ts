import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Matches, Min, Max } from 'class-validator';

export class CreateOrderDto {
  @ApiProperty({ example: 'A1' })
  @Matches(/^[A-Z0-9-]{1,32}$/)
  sku!: string;
  @ApiProperty({ example: 1, minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  quantity!: number;
}
