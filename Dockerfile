FROM eclipse-temurin:21-jre-alpine
WORKDIR /app

RUN addgroup -S finsight && adduser -S -G finsight finsight
COPY --chown=finsight:finsight backend/target/*.jar /app/app.jar
USER finsight

EXPOSE 8080
ENTRYPOINT ["java", \
  "-XX:+UseContainerSupport", \
  "-XX:MaxRAMPercentage=75.0", \
  "-XX:TieredStopAtLevel=1", \
  "-Djava.security.egd=file:/dev/./urandom", \
  "-jar", "/app/app.jar"]
