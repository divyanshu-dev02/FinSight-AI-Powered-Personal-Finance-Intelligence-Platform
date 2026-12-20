package com.finsight.imports.service;

import java.util.*;
import java.util.regex.Pattern;

/** Deterministic display evidence. Neither a person's name nor a transfer rail establishes purpose. */
public record Narration(String channel, String counterparty, String type, String reference, String vpa,
                        String bank, String remark, String evidence) {
    private static final Pattern RAIL = Pattern.compile(
            "(?i)\\b(SERVICE CHARGES|BY CLG|CLG|DIVIDEND|CASH WITHDRAWAL|CASH-BNA|UPI|NEFT|IMPS|RTGS|NACH|ECS|POS|ATM|CHQ|CHEQUE|DEBIT CARD|CREDIT CARD|CASH DEPOSIT|AUTO[ -]DEBIT|BANK TRANSFER|BANK CHARGES|INTEREST|SALARY|REFUND)\\b");
    private static final Pattern REFERENCE = Pattern.compile(
            "(?i)^(?:REF[ :#-]*[A-Z0-9]{3,}|[A-Z]{2,8}[0-9]{6,}|[0-9]{6,22})$");
    private static final Pattern TECHNICAL = Pattern.compile(
            "(?i)^(?:CR|DR|P2M|P2P|TRF|TRANSFER|PAYMENT|PAID|SALARY|REFUND|EMI|RENT|BY|TO|FROM|BRN|INR|UPI|NEFT|IMPS|RTGS|NACH|ECS|POS|[0-9]+)$");
    private static final Pattern COMPANY = Pattern.compile(
            "(?i)\\b(enterprises|industries|technologies|limited|ltd|llp|private|pvt|finance|services|solutions|corporation|stores|company)\\b");
    private static final Map<String,String> MERCHANTS = Map.ofEntries(
            Map.entry("SWIGGY", "Swiggy"), Map.entry("SWIGGY INDIA", "Swiggy"), Map.entry("SWIGGY LIMITED", "Swiggy"),
            Map.entry("ZOMATO", "Zomato"), Map.entry("BLINKIT", "Blinkit"), Map.entry("ZEPTO", "Zepto"),
            Map.entry("CHAAYOS", "Chaayos"), Map.entry("SWIGGY INSTAMART", "Swiggy Instamart"));
    private static final Set<String> GATEWAYS = Set.of("AMAZON PAY","RAZORPAY","PAYTM","PHONEPE","CASHFREE");
    private static final Set<String> BANKS = Set.of("HDFC","ICIC","SBIN","KKBK","UTIB","IDFB","PUNB","CNRB");

    public static Narration parse(String description, String merchant) {
        String raw = Objects.toString(description, "").strip().replaceAll("\\s+", " ");
        var match = RAIL.matcher(raw);
        String channel = match.find() ? match.group().toUpperCase(Locale.ROOT) : null;
        if ("CHQ".equals(channel) || "CLG".equals(channel) || "BY CLG".equals(channel)) channel = "CHEQUE";
        if ("CASH-BNA".equals(channel)) channel = "CASH DEPOSIT";
        if ("SERVICE CHARGES".equals(channel) && (merchant == null || merchant.isBlank())) {
            String fee = raw.substring(match.end()).replaceFirst("^[- :/]+", "").strip();
            return new Narration("BANK CHARGES", fee.isBlank() || fee.length() > 100 ? "Service charge" : fee,
                    "Bank charge", null, null, null, null, "Bank service charge marker");
        }
        String name = merchant == null || merchant.isBlank() ? null : merchant.strip().replaceAll("\\s+", " ");
        String source = name == null ? null : "Merchant field";
        String ref = null, bank = null, vpa = null, remark = null;
        boolean multiple = false;
        if (channel != null) {
            String body = raw.substring(match.end()).replaceFirst("(?i)^\\s*(?:DR|CR)\\b", "");
            body = body.replaceFirst("(?i)^\\s*BRN SALARY TRF BY[- ]+", "");
            if ("CHEQUE".equals(channel))
                body = body.replaceFirst("(?i)^.*?BANK[^,]*,\\s*", "").replaceFirst("(?i)^\\s*PAID\\b", "");
            for (String part : body.split("[/|:;]|\\s*-\\s*(?=\\d{6,}|[\\p{L}])")) {
                String token = part.strip().replaceFirst("-+$", "").strip();
                if (token.isEmpty() || token.equalsIgnoreCase("MICR") || token.equalsIgnoreCase("MICR Inward Clearing") || token.equalsIgnoreCase("SELF") || token.equalsIgnoreCase("URGENT") || token.equalsIgnoreCase("NONE")) continue;
                String upper = token.toUpperCase(Locale.ROOT);
                if (token.contains("@")) {
                    if ("UPI".equals(channel) && NarrationClassifier.HANDLE.matcher(token).matches()) {
                        if (vpa != null) multiple = true;
                        vpa = token.toLowerCase(Locale.ROOT);
                    }
                } else if (upper.matches("[A-Z]{4}0[A-Z0-9]{6}")) {
                    bank = upper;
                } else if (REFERENCE.matcher(token).matches() || upper.matches("[A-Z]{4}R[0-9]{6,}")) {
                    if (ref == null || ref.startsWith("REF")) ref = upper;
                    if (upper.length() > 4 && BANKS.contains(upper.substring(0,4))) bank = upper.substring(0,4);
                } else if (BANKS.contains(upper)) {
                    bank = upper;
                } else if (upper.matches("[A-Z]{4}R?[0-9]{5,}")) {
                    if (ref == null) ref = upper;
                } else if (!TECHNICAL.matcher(token).matches() && token.length() <= 100
                        && token.matches("[\\p{L}][\\p{L}\\p{M} .&'0-9]{1,99}")) {
                    if (name == null && Set.of("NEFT","UPI","IMPS","RTGS","NACH","ECS","POS","DEBIT CARD","CREDIT CARD","AUTO DEBIT","CHEQUE","DIVIDEND","CASH WITHDRAWAL","CASH DEPOSIT").contains(channel)) {
                        name = token;
                        source = "Name in bank narration";
                    } else if (remark == null && !token.equalsIgnoreCase(name)) remark = token;
                }
            }
        }
        if (multiple) return new Narration(channel, null, "Unknown", ref, null, bank, null, "Multiple payment addresses");
        String alias = name != null ? name.toUpperCase(Locale.ROOT) : vpa == null ? "" :
                vpa.substring(0, vpa.indexOf('@')).toUpperCase(Locale.ROOT);
        String type = "Unknown";
        if (MERCHANTS.containsKey(alias)) {
            name = MERCHANTS.get(alias);
            source = "Recognized merchant alias";
            type = "Merchant";
        } else if (GATEWAYS.contains(alias)) {
            type = "Payment service";
            if ("AMAZON PAY".equals(alias)) name = "Amazon Pay";
        } else if (name != null) {
            if (alias.matches(".*\\bBANK(?: LTD\\.?| LIMITED)?$")) type = "Financial institution";
            else if (COMPANY.matcher(name).find()) type = "Organization";
            else if (merchant != null && !merchant.isBlank()) type = "Merchant";
            else if (name.matches("[\\p{L}\\p{M}]+(?: [\\p{L}\\p{M}]+){1,3}")) type = "Possible individual";
            if (alias.equals(name) && !type.equals("Financial institution"))
                name = Arrays.stream(name.split(" ")).map(t -> t.isEmpty() || t.length() <= 2 ? t :
                        t.substring(0,1) + t.substring(1).toLowerCase(Locale.ROOT)).collect(java.util.stream.Collectors.joining(" "));
        }
        if (name == null && vpa != null) source = "Payment address only";
        return new Narration(channel, name, type, ref, vpa, bank, remark, source);
    }
}
