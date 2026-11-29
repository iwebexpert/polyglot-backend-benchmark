package mortgagelab.domain;

public enum PropertyType implements Coded {
  NEW_BUILDING("new_building"),
  SECONDARY("secondary");

  private final String code;

  PropertyType(String code) {
    this.code = code;
  }

  @Override
  public String code() {
    return code;
  }
}
