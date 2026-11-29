package mortgagelab.domain;

/** Why a program is unavailable. Clients branch on codes; messages are for people. */
public enum ReasonCode implements Coded {
  DOWN_PAYMENT_TOO_LOW("down_payment_too_low"),
  PROPERTY_TYPE_NOT_ALLOWED("property_type_not_allowed"),
  FAMILY_PROGRAM_REQUIRED("family_program_required");

  private final String code;

  ReasonCode(String code) {
    this.code = code;
  }

  @Override
  public String code() {
    return code;
  }
}
