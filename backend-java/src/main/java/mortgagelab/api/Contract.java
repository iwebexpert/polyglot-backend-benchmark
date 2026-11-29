package mortgagelab.api;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.lang.reflect.RecordComponent;
import java.math.BigDecimal;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import java.util.SequencedMap;
import java.util.regex.Pattern;
import mortgagelab.api.Problem.ErrorDetail;
import mortgagelab.api.Problem.ErrorModel;
import mortgagelab.domain.Annuity;
import mortgagelab.domain.Application;
import mortgagelab.domain.BankProgram;
import mortgagelab.domain.Coded;
import mortgagelab.domain.Mortgage;
import mortgagelab.domain.Offer;
import mortgagelab.domain.Payment;
import mortgagelab.domain.PropertyType;
import mortgagelab.domain.Reason;
import mortgagelab.domain.Rules;
import mortgagelab.domain.TermsUpdate;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.jackson.JacksonMixin;

/** The API contract: the Java types the OpenAPI document is built from, and their mapping. */
public final class Contract {
  private Contract() {}

  // ---------------------------------------------------------------------------
  // Wire types. Decimals travel as JSON strings: JavaScript parses JSON numbers
  // into binary floats, which cannot hold amounts like 0.1 exactly. Records keep
  // Money and Percent apart.
  // ---------------------------------------------------------------------------

  /** How a decimal travels as a JSON string: one definition for validation and OpenAPI. */
  public record WireFormat(String name, Pattern pattern, String description, String example) {
    static WireFormat of(String name, String regex, String description, String example) {
      // Java regex: \d is [0-9], as in Go and JavaScript.
      return new WireFormat(name, Pattern.compile(regex), description, example);
    }

    public Optional<BigDecimal> parse(String text) {
      return pattern.matcher(text).matches() ? Optional.of(new BigDecimal(text)) : Optional.empty();
    }

    BigDecimal parseOrThrow(String text) {
      return parse(text)
          .orElseThrow(
              () -> new IllegalArgumentException("expected a decimal string matching " + pattern));
    }
  }

  public record MoneyInput(BigDecimal value) {
    static final WireFormat FORMAT =
        WireFormat.of(
            "MoneyInput",
            "^\\d{1,12}(\\.\\d{1,2})?$",
            "Non-negative amount in US dollars: a decimal string with up to 12 integer and 2"
                + " fractional digits.",
            "500000.00");

    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static MoneyInput fromJson(String text) {
      return new MoneyInput(FORMAT.parseOrThrow(text));
    }

    @JsonValue
    public String json() {
      return Rules.plain(value);
    }
  }

  public record Money(BigDecimal value) {
    static final WireFormat FORMAT =
        WireFormat.of(
            "Money",
            "^-?\\d+\\.\\d{2}$",
            "Amount in US dollars: a decimal string with exactly 2 fractional digits.",
            "2398.20");

    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static Money fromJson(String text) {
      return new Money(FORMAT.parseOrThrow(text));
    }

    @JsonValue
    public String json() {
      return value.setScale(Annuity.MONEY_SCALE).toPlainString();
    }
  }

  public record Percent(BigDecimal value) {
    static final WireFormat FORMAT =
        WireFormat.of(
            "Percent",
            "^\\d{1,2}(\\.\\d{1,2})?$",
            "Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.",
            "6.00");

    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static Percent fromJson(String text) {
      return new Percent(FORMAT.parseOrThrow(text));
    }

    @JsonValue
    public String json() {
      return value.setScale(2).toPlainString();
    }
  }

  /** The wire types, in the order of their schemas in the OpenAPI document. */
  static final SequencedMap<Class<?>, WireFormat> WIRE_FORMATS;

  static {
    var formats = new LinkedHashMap<Class<?>, WireFormat>();
    formats.put(MoneyInput.class, MoneyInput.FORMAT);
    formats.put(Money.class, Money.FORMAT);
    formats.put(Percent.class, Percent.FORMAT);
    WIRE_FORMATS = Collections.unmodifiableSequencedMap(formats);
  }

  /** Enums travel as their codes ("new_building"); the domain stays free of Jackson annotations. */
  @JacksonMixin(Coded.class)
  interface CodedMixin {
    @JsonValue
    String code();
  }

  // ---------------------------------------------------------------------------
  // Programs.
  // ---------------------------------------------------------------------------

  @Schema(name = "Program")
  public record ProgramDto(
      @Schema(example = "bank-a") String id,
      @Schema(example = "Bank A") String name,
      @Schema(description = "Annual interest rate, %.") Percent annualRate,
      @Schema(description = "Minimum down payment, % of the property price.", example = "20.00")
          Percent minDownPaymentPercent,
      @Schema(description = "Allowed property types; empty means any.")
          List<PropertyType> propertyTypes,
      @Schema(description = "Only for borrowers who meet the family program conditions.")
          boolean familyProgramOnly) {

    static ProgramDto from(BankProgram p) {
      return new ProgramDto(
          p.id(),
          p.name(),
          new Percent(p.annualRate()),
          new Percent(p.minDownPaymentPercent()),
          p.propertyTypes(),
          p.familyProgramOnly());
    }
  }

  public record ProgramList(List<ProgramDto> programs) {}

  public record UpdateProgramRequest(
      @Schema(
              description = "New annual interest rate, %. Must be greater than 0.",
              example = "5.50")
          @Nullable Percent annualRate,
      @Schema(description = "New minimum down payment, % of the property price.", example = "15.00")
          @Nullable Percent minDownPaymentPercent) {

    @AssertTrue(message = "expected at least one property")
    public boolean hasChanges() {
      return annualRate != null || minDownPaymentPercent != null;
    }

    TermsUpdate toDomain() {
      return new TermsUpdate(
          annualRate == null ? null : annualRate.value(),
          minDownPaymentPercent == null ? null : minDownPaymentPercent.value());
    }
  }

  // ---------------------------------------------------------------------------
  // Calculation.
  // ---------------------------------------------------------------------------

  static final String TERM_MESSAGE =
      "expected number between " + Mortgage.MIN_TERM_YEARS + " and " + Mortgage.MAX_TERM_YEARS;

  public record CalculateRequest(
      @Schema(description = "Property price. Must be greater than 0.", example = "500000")
          MoneyInput price,
      @Schema(description = "Down payment. Must be less than the price.", example = "100000")
          MoneyInput downPayment,
      @Schema(description = "Loan term in years.", example = "30")
          @Min(value = Mortgage.MIN_TERM_YEARS, message = TERM_MESSAGE)
          @Max(value = Mortgage.MAX_TERM_YEARS, message = TERM_MESSAGE)
          int termYears,
      @Schema(example = "new_building") PropertyType propertyType,
      @Schema(
              description = "The borrower meets the family mortgage program conditions.",
              example = "true")
          boolean familyProgram) {

    Application toDomain() {
      return new Application(
          price.value(), downPayment.value(), termYears, propertyType, familyProgram);
    }
  }

  public record CalculateResponse(
      @Schema(description = "One offer per program, in program order.") List<OfferDto> offers) {}

  @Schema(name = "Offer")
  public record OfferDto(
      @Schema(example = "bank-a") String programId,
      @Schema(example = "Bank A") String programName,
      boolean available,
      @Schema(description = "Annual interest rate, %.") Percent annualRate,
      @Schema(description = "Price minus down payment.", example = "400000.00") Money loanAmount,
      @Schema(description = "Present only when the program is available.")
          @Nullable PaymentDto payment,
      @Schema(description = "Why the program is unavailable; empty when available.")
          List<Reason> reasons) {

    static OfferDto from(Offer offer) {
      var program = offer.program();
      var rate = new Percent(program.annualRate());
      var loan = new Money(offer.loanAmount());
      return switch (offer) {
        case Offer.Available(_, _, var payment) ->
            new OfferDto(
                program.id(),
                program.name(),
                true,
                rate,
                loan,
                PaymentDto.from(payment),
                List.of());
        case Offer.Unavailable(_, _, var reasons) ->
            new OfferDto(program.id(), program.name(), false, rate, loan, null, reasons);
      };
    }
  }

  @Schema(name = "Payment")
  public record PaymentDto(
      @Schema(description = "Monthly annuity payment.") Money monthly,
      @Schema(description = "Sum of all payments.", example = "863352.00") Money total,
      @Schema(description = "Total minus loan amount.", example = "463352.00") Money overpayment) {

    static PaymentDto from(Payment payment) {
      return new PaymentDto(
          new Money(payment.monthly()),
          new Money(payment.total()),
          new Money(payment.overpayment()));
    }
  }

  /**
   * An optional property: its type is marked {@code @Nullable}. Everything else is required, and
   * the API never sends or accepts null.
   */
  static boolean isOptional(RecordComponent component) {
    return component.getAnnotatedType().isAnnotationPresent(Nullable.class);
  }

  /** Request bodies: checked by {@link RequestValidation} before Jackson binds them. */
  static final List<Class<? extends Record>> REQUESTS =
      List.of(CalculateRequest.class, UpdateProgramRequest.class);

  /** Records in the OpenAPI document: their required properties and wire types come from here. */
  static final List<Class<? extends Record>> SCHEMAS =
      List.of(
          ProgramDto.class,
          ProgramList.class,
          UpdateProgramRequest.class,
          CalculateRequest.class,
          CalculateResponse.class,
          OfferDto.class,
          PaymentDto.class,
          Reason.class,
          ErrorModel.class,
          ErrorDetail.class);
}
